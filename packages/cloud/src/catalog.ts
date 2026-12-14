import {
  type CatalogDocument,
  type CloudStore,
  type Clock,
  JsonValueSchema,
  type Signer,
  type StoreEntry,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { type Mutex } from './mutex.js'
import {
  ACCOUNTS,
  AccountRowSchema,
  type AccountRow,
  CATALOG_STATE,
  CATALOG_STATE_KEY,
  CatalogStateRowSchema,
  type CatalogStateRow,
  PACKAGES,
  PackageRowSchema,
  type PackageRow,
  readRow,
} from './rows.js'
import { compareVersions, latestVersion } from './semver.js'
import { sha256HexOfText } from './sha256.js'

/**
 * The store catalog (specs/store R8, R15, R16): rebuilt from storage on every
 * request, issued as one signed document whose `seq` moves only when the
 * content does — which is why the document's `generatedAt` is "when the
 * content last changed", not the time of the request.
 */

/** Cap of packages in one document (specs/store「字段上限」). */
const MAX_PACKAGES = 500
/** Listed versions per package, newest first (specs/store R8). */
const MAX_VERSIONS = 20
/**
 * `generatedAt` of a catalog that was never issued. It only appears in a
 * document built before the first issuance (never served): the issuer replaces
 * it with the wall-clock time of the first content change. Fixed, not "now",
 * so building twice from the same storage stays byte-identical.
 */
const NEVER = '1970-01-01T00:00:00.000Z'

export const VERSION_COUNTS = 'versionCounts'

/**
 * Per-version server and skill counts, taken from the upload's inspection.
 * The package row's version records (the protocol `PackageVersion`) carry no
 * counts, and the catalog entry's `latest` needs them (specs/store R15).
 */
export const VersionCountsSchema = z.strictObject({
  servers: z.number().int().nonnegative(),
  skills: z.number().int().nonnegative(),
})
export type VersionCounts = z.output<typeof VersionCountsSchema>

/** The stored key of a version's count row. */
export function versionCountsKey(packageId: string, version: string): string {
  return `${packageId}@${version}`
}

/**
 * The account row behind an account id. Accounts are keyed by email, so this
 * goes through the collection's index — the only lookup the package rows'
 * `ownerAccountId` allows.
 */
export async function accountRowOf(store: CloudStore, accountId: string): Promise<AccountRow | null> {
  for (const doc of await store.find(ACCOUNTS, accountId)) {
    const parsed = AccountRowSchema.safeParse(doc.value)
    if (parsed.success) return parsed.data
  }
  return null
}

/** A version's counts, or zeros when the upload predates the row (or is gone). */
async function versionCountsOf(store: CloudStore, packageId: string, version: string): Promise<VersionCounts> {
  const row = await readRow(store, VERSION_COUNTS, versionCountsKey(packageId, version), VersionCountsSchema)
  return row ?? { servers: 0, skills: 0 }
}

/** The one catalog entry of a published package row, or `null` when it must not be listed. */
async function entryOf(store: CloudStore, row: PackageRow): Promise<StoreEntry | null> {
  if (row.status !== 'published') return null
  const active = row.versions.filter((version) => !version.yanked)
  if (active.length === 0) return null
  const owner = await accountRowOf(store, row.ownerAccountId)
  // A published package without a resolvable owner cannot fill `publisher`
  // with a display name, so it stays out of the catalog.
  if (owner === null) return null
  const newest = latestVersion(active.map((version) => version.version))
  const latest = newest === null ? undefined : active.find((version) => version.version === newest)
  if (latest === undefined) return null
  const counts = await versionCountsOf(store, row.id, latest.version)
  const versions = [...row.versions]
    .sort((left, right) => compareVersions(right.version, left.version))
    .slice(0, MAX_VERSIONS)
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    description: row.description,
    category: row.category,
    iconEmoji: row.iconEmoji,
    tags: [...row.tags],
    homepage: row.homepage,
    repository: row.repository,
    // The paid badge of the latest version (specs/store R26 〔2026-12-13 补 ·
    // 付费预留〕); free packages carry no access field at all.
    ...(latest.access !== undefined ? { access: latest.access } : {}),
    publisher: { name: owner.displayName, verified: owner.isAdmin },
    downloads: row.downloads,
    latest: {
      version: latest.version,
      publishedAt: latest.createdAt,
      changelog: latest.changelog,
      sha256: latest.sha256,
      size: latest.size,
      permissions: [...latest.permissions],
      servers: counts.servers,
      skills: counts.skills,
    },
    versions: versions.map((version) => ({
      version: version.version,
      publishedAt: version.createdAt,
      changelog: version.changelog,
      sha256: version.sha256,
      size: version.size,
      yanked: version.yanked,
    })),
  }
}

/** Rebuilds the catalog document from storage (R15, R8); never talks to the network. */
export async function buildCatalogDocument(store: CloudStore): Promise<CatalogDocument> {
  const state = await readRow(store, CATALOG_STATE, CATALOG_STATE_KEY, CatalogStateRowSchema)
  const entries: StoreEntry[] = []
  for (const doc of await store.list(PACKAGES)) {
    const parsed = PackageRowSchema.safeParse(doc.value)
    if (!parsed.success) continue
    const entry = await entryOf(store, parsed.data)
    if (entry !== null) entries.push(entry)
  }
  entries.sort((left, right) => {
    if (left.downloads !== right.downloads) return right.downloads - left.downloads
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
  return {
    version: 1,
    seq: state === null ? 1 : state.seq,
    generatedAt: state?.generatedAt ?? NEVER,
    packages: entries.slice(0, MAX_PACKAGES),
  }
}

/** The issued catalog: the payload, its signature, its ETag, and whether `seq` moved. */
export interface CatalogEnvelope {
  /** The catalog document as JSON text; the signature covers its UTF-8 bytes. */
  payload: string
  signature: { algorithm: 'Ed25519'; keyId: string; value: string }
  /** `"…"` — the quoted lowercase hex SHA-256 of the payload (specs/store R16). */
  etag: string
  /** `true` when this issuance advanced `seq`. */
  changed: boolean
}

function parseState(store: CloudStore): Promise<CatalogStateRow | null> {
  return readRow(store, CATALOG_STATE, CATALOG_STATE_KEY, CatalogStateRowSchema)
}

async function etagOf(payload: string): Promise<string> {
  return `"${await sha256HexOfText(payload)}"`
}

/**
 * Signs catalog payloads (specs/store R16, R17 gives the key management to the
 * adapters). Every issuance rebuilds the document and compares its payload
 * with the last signed one byte for byte: only a difference advances `seq`,
 * and the document's `generatedAt` is the stored time of that last change —
 * so an unchanged store re-issues the identical payload, which is what makes
 * `If-None-Match` / 304 work.
 */
export class CatalogIssuer {
  private readonly store: CloudStore
  private readonly signer: Signer
  private readonly clock: Clock
  private readonly mutex: Mutex

  constructor(options: { store: CloudStore; signer: Signer; clock: Clock; mutex: Mutex }) {
    this.store = options.store
    this.signer = options.signer
    this.clock = options.clock
    this.mutex = options.mutex
  }

  /** Rebuilds, signs and — only when the content changed — advances `seq` from 1. */
  issue(): Promise<CatalogEnvelope> {
    return this.mutex.run(async () => {
      // Absent state reads as "never issued": seq 0, so the first payload is seq 1.
      const state: CatalogStateRow = (await parseState(this.store)) ?? { seq: 0, lastPayload: null, generatedAt: null }
      const rebuilt = await buildCatalogDocument(this.store)
      if (JSON.stringify(rebuilt) === state.lastPayload) {
        return this.envelopeOf(state.lastPayload, false)
      }
      const seq = state.seq + 1
      const generatedAt = new Date(this.clock.now()).toISOString()
      const payload = JSON.stringify({ version: 1 as const, seq, generatedAt, packages: rebuilt.packages })
      await this.store.put(
        CATALOG_STATE,
        CATALOG_STATE_KEY,
        JsonValueSchema.parse({ seq, lastPayload: payload, generatedAt }),
      )
      return this.envelopeOf(payload, true)
    })
  }

  private async envelopeOf(payload: string, changed: boolean): Promise<CatalogEnvelope> {
    return {
      payload,
      signature: {
        algorithm: 'Ed25519',
        keyId: this.signer.keyId,
        value: await this.signer.sign(new TextEncoder().encode(payload)),
      },
      etag: await etagOf(payload),
      changed,
    }
  }
}
