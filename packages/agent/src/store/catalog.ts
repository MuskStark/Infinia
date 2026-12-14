import {
  CatalogDocumentSchema,
  JsonValueSchema,
  SignedCatalogSchema,
  type CatalogDocument,
  type CatalogPage,
  type Clock,
  type Ed25519Verifier,
  type GuardedHttpResponse,
  type GuardedHttpPort,
  type Logger,
  type SignedCatalog,
  type StoreEntry,
  type StorePort,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { filterEntries, sortedCatalogEntry, sortEntries, type CatalogQuery } from './catalog-query.js'
import {
  base64ToBytes,
  type ResolvedStoreSource,
  type StoreConfigSource,
  type StorePublicKeys,
} from './config.js'
import { StoreError } from './errors.js'

/**
 * The signed-catalog pipeline (specs/store R4–R8): one guarded request,
 * Ed25519 verification over the payload bytes (fail-closed on unknown keys),
 * and a verified snapshot under one `StorePort` key, served stale when a
 * later request fails. Query semantics live in `catalog-query.ts`.
 */

/** `StorePort` key of the last verified snapshot: `{ fetchedAt, etag, envelope }` (R5). */
export const STORE_SNAPSHOT_KEY = 'store/snapshot'
/** `StorePort` key of the throttle/backoff state: `{ nextFetchAt, backoffMs }` (R6). */
export const STORE_STATE_KEY = 'store/state'

/** Path of the signed catalog document on the cloud origin. */
export const CATALOG_PATH = '/api/v1/store/catalog'
/** Two fetches are at least this far apart; the refresh route is exempt (R6). */
export const CATALOG_THROTTLE_MS = 60_000
/** Backoff after a failed fetch starts here and doubles up to the cap (R6). */
export const CATALOG_BACKOFF_START_MS = 30_000
export const CATALOG_BACKOFF_MAX_MS = 1_800_000
/** Deadline of one catalog request; redirects and private hosts live in the port (R2/R3). */
export const CATALOG_TIMEOUT_MS = 30_000

const SnapshotSchema = z.strictObject({
  fetchedAt: z.iso.datetime(),
  etag: z.string().nullable(),
  envelope: SignedCatalogSchema,
})
type Snapshot = z.infer<typeof SnapshotSchema>

const FetchStateSchema = z.strictObject({ nextFetchAt: z.number(), backoffMs: z.number() })
type FetchState = z.infer<typeof FetchStateSchema>

export interface CatalogFetcherOptions {
  config: StoreConfigSource
  store: StorePort
  http: GuardedHttpPort
  /** Ed25519 over the payload's UTF-8 bytes (R4); the adapters provide the real one. */
  verify: Ed25519Verifier
  clock: Clock
  logger: Logger
}

const isoTimestamp = (epochMs: number): string => new Date(epochMs).toISOString()

/** The transport-level `code` of a guarded-port rejection, for the log record. */
export function transportCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Envelope shape failures count as signature failures (R7 groups the two refusals). */
function parseEnvelope(body: Uint8Array): SignedCatalog {
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(body))
  } catch {
    throw new StoreError('STORE_SIGNATURE_INVALID')
  }
  const envelope = SignedCatalogSchema.safeParse(parsed)
  if (!envelope.success) throw new StoreError('STORE_SIGNATURE_INVALID')
  return envelope.data
}

export class CatalogFetcher {
  private readonly config: StoreConfigSource
  private readonly store: StorePort
  private readonly http: GuardedHttpPort
  private readonly verify: Ed25519Verifier
  private readonly clock: Clock
  private readonly logger: Logger

  constructor(options: CatalogFetcherOptions) {
    this.config = options.config
    this.store = options.store
    this.http = options.http
    this.verify = options.verify
    this.clock = options.clock
    this.logger = options.logger
  }

  /** The origin the traffic uses right now; also feeds the install flow's download URLs. */
  source(): Promise<ResolvedStoreSource> {
    return this.config.resolve()
  }

  /** Unconditional refresh (POST /store/refresh): ignores the throttle, throws on failure. */
  forceFetch(signal?: AbortSignal): Promise<{ fetchedAt: string }> {
    return this.attempt(signal)
  }

  /**
   * R6 prelude of every catalog-reading route: fetch when due; with an
   * existing snapshot a failure only enters backoff and the route keeps
   * serving it (R7, `stale: true`), without one the error propagates.
   */
  async ensureFresh(signal?: AbortSignal): Promise<void> {
    const state = await this.readState()
    if (state !== null && this.clock.now() < state.nextFetchAt) return
    try {
      await this.attempt(signal)
    } catch (error) {
      if ((await this.readSnapshot()) !== null) return
      throw error
    }
  }

  /** The verified snapshot as a {@link CatalogPage} (R7's `stale` until a fetch succeeds). */
  async page(query?: CatalogQuery): Promise<CatalogPage> {
    const current = await this.current()
    return {
      items: filterEntries(current.document.packages, query),
      nextCursor: null,
      fetchedAt: current.snapshot.fetchedAt,
      stale: await this.isStale(),
    }
  }

  /** Every entry in R8 order (downloads desc, id asc). */
  async entries(): Promise<StoreEntry[]> {
    const current = await this.current()
    return sortEntries(current.document.packages)
  }

  /** One entry by id; unknown ids read as `PACKAGE_NOT_FOUND`. */
  async entry(id: string): Promise<StoreEntry> {
    const current = await this.current()
    const found = current.document.packages.find((candidate) => candidate.id === id)
    if (found === undefined) throw new StoreError('PACKAGE_NOT_FOUND')
    return sortedCatalogEntry(found)
  }

  /** Case-insensitive substring search with the kind filter (R8 order). */
  async search(query: CatalogQuery): Promise<StoreEntry[]> {
    const current = await this.current()
    return filterEntries(current.document.packages, query)
  }

  /** One fetch round: request, verify (R4), persist snapshot + throttle state (R5/R6). */
  private async attempt(signal?: AbortSignal): Promise<{ fetchedAt: string }> {
    try {
      return await this.request(signal)
    } catch (error) {
      if (error instanceof StoreError) await this.registerFailure()
      throw error
    }
  }

  private async request(signal?: AbortSignal): Promise<{ fetchedAt: string }> {
    const source = await this.config.resolve()
    if (source.url === '') throw new StoreError('UPSTREAM_STORE_FAILED')
    const snapshot = await this.readSnapshot()
    const headers: Record<string, string> = {}
    if (snapshot?.etag !== undefined && snapshot.etag !== null && snapshot.etag !== '') {
      headers['If-None-Match'] = snapshot.etag
    }
    let response: GuardedHttpResponse
    try {
      response = await this.http.request(
        `${source.url}${CATALOG_PATH}`,
        { headers, allowPrivate: source.allowPrivate, timeoutMs: CATALOG_TIMEOUT_MS },
        signal,
      )
    } catch (error) {
      this.logger.warn('catalog fetch failed at the transport level', {
        code: transportCodeOf(error) ?? null,
        url: `${source.url}${CATALOG_PATH}`,
      })
      throw new StoreError('UPSTREAM_STORE_FAILED')
    }
    const now = this.clock.now()
    if (response.status === 304 && snapshot !== null) {
      const kept: Snapshot = { fetchedAt: isoTimestamp(now), etag: snapshot.etag, envelope: snapshot.envelope }
      await this.store.set(STORE_SNAPSHOT_KEY, JsonValueSchema.parse(kept))
      await this.writeState({ nextFetchAt: now + CATALOG_THROTTLE_MS, backoffMs: 0 })
      return { fetchedAt: kept.fetchedAt }
    }
    if (response.status !== 200) throw new StoreError('UPSTREAM_STORE_FAILED')
    const envelope = parseEnvelope(response.body)
    await this.verifiedDocument(envelope, source.keys)
    const fresh: Snapshot = { fetchedAt: isoTimestamp(now), etag: response.headers['etag'] ?? null, envelope }
    await this.store.set(STORE_SNAPSHOT_KEY, JsonValueSchema.parse(fresh))
    await this.writeState({ nextFetchAt: now + CATALOG_THROTTLE_MS, backoffMs: 0 })
    return { fetchedAt: fresh.fetchedAt }
  }

  /** R4 in order: algorithm, trusted keyId (fail-closed), signature over the payload bytes — only then parse. */
  private async verifiedDocument(envelope: SignedCatalog, keys: StorePublicKeys): Promise<CatalogDocument> {
    if (envelope.signature.algorithm !== 'Ed25519') throw new StoreError('STORE_SIGNATURE_INVALID')
    const publicKey = keys[envelope.signature.keyId]
    if (publicKey === undefined) throw new StoreError('STORE_SIGNATURE_INVALID')
    const payloadBytes = new TextEncoder().encode(envelope.payload)
    if (!(await this.verify(payloadBytes, base64ToBytes(envelope.signature.value), publicKey))) {
      throw new StoreError('STORE_SIGNATURE_INVALID')
    }
    let parsedPayload: unknown
    try {
      parsedPayload = JSON.parse(envelope.payload)
    } catch {
      throw new StoreError('STORE_SIGNATURE_INVALID')
    }
    const document = CatalogDocumentSchema.safeParse(parsedPayload)
    if (!document.success) throw new StoreError('STORE_SIGNATURE_INVALID')
    return document.data
  }

  /** The verified snapshot with its document; absent or corrupt reads as never-fetched (R7). */
  private async current(): Promise<{ snapshot: Snapshot; document: CatalogDocument }> {
    const snapshot = await this.readSnapshot()
    if (snapshot === null) throw new StoreError('UPSTREAM_STORE_FAILED')
    let parsedPayload: unknown
    try {
      parsedPayload = JSON.parse(snapshot.envelope.payload)
    } catch {
      this.logger.warn('snapshot payload is not JSON; treating the snapshot as absent', { key: STORE_SNAPSHOT_KEY })
      throw new StoreError('UPSTREAM_STORE_FAILED')
    }
    const document = CatalogDocumentSchema.safeParse(parsedPayload)
    if (!document.success) {
      this.logger.warn('snapshot payload is not a catalog document; treating the snapshot as absent', {
        key: STORE_SNAPSHOT_KEY,
      })
      throw new StoreError('UPSTREAM_STORE_FAILED')
    }
    return { snapshot, document: document.data }
  }

  /** R6: 30 s after the first failure, doubling, capped at 30 minutes. */
  private async registerFailure(): Promise<void> {
    const state = await this.readState()
    const previous = state?.backoffMs ?? 0
    const backoffMs = previous === 0 ? CATALOG_BACKOFF_START_MS : Math.min(previous * 2, CATALOG_BACKOFF_MAX_MS)
    await this.writeState({ nextFetchAt: this.clock.now() + backoffMs, backoffMs })
  }

  /** True while the last fetch failed and an older snapshot is being served (R7). */
  private async isStale(): Promise<boolean> {
    const state = await this.readState()
    return state !== null && state.backoffMs > 0
  }

  private async writeState(state: FetchState): Promise<void> {
    await this.store.set(STORE_STATE_KEY, JsonValueSchema.parse(state))
  }

  private readSnapshot(): Promise<Snapshot | null> {
    return this.readKey(STORE_SNAPSHOT_KEY, SnapshotSchema, 'store snapshot')
  }

  private readState(): Promise<FetchState | null> {
    return this.readKey(STORE_STATE_KEY, FetchStateSchema, 'fetch state')
  }

  /** Unreadable or corrupt keys behave like absent ones, with a warn. */
  private async readKey<T>(key: string, schema: z.ZodType<T>, label: string): Promise<T | null> {
    let raw: unknown
    try {
      raw = await this.store.get(key)
    } catch {
      this.logger.warn(`${label} key is unreadable; treating it as absent`, { key })
      return null
    }
    if (raw === null) return null
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      this.logger.warn(`${label} key is corrupt; treating it as absent`, { key })
      return null
    }
    return parsed.data
  }
}
