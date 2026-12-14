import {
  FakeClock,
  FakeLogger,
  FakeStorePort,
  type CatalogDocument,
  type GuardedHttpInit,
  type GuardedHttpResponse,
  type SignedCatalog,
  type StoreConfig,
  type StoreEntry,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { CATALOG_PATH, CatalogFetcher, STORE_SNAPSHOT_KEY, STORE_STATE_KEY } from './catalog.js'
import { comparePackageVersions, sortedCatalogEntry } from './catalog-query.js'
import { createStoreConfigSource, emptyStoreConfig } from './config.js'
import { StoreError } from './errors.js'
import {
  FakeGuardedHttp,
  FakeTransportError,
  makeTestSigner,
  webCryptoEd25519Verifier,
  type TestStoreSigner,
} from './testing.js'

/**
 * The signed-catalog pipeline (specs/store R4–R8, examples E1–E7): real
 * Ed25519 verification over the payload bytes, the snapshot and its 304
 * refresh, throttle and backoff on a fake clock, stale serving, and the
 * R8 sorting with the query / kind filters. E6's DNS half lives in the
 * guarded-port adapter (card R10.9); here the core's side is covered: the
 * `allowPrivate` flag handed to the port and the refusal translation.
 */

const ISO_NOW = '2026-12-01T00:00:00.000Z'
const NOW_MS = Date.parse(ISO_NOW)
const SHA_A = 'aa'.repeat(32)

function makeEntry(
  input: {
    id?: string
    name?: string
    summary?: string
    tags?: string[]
    downloads?: number
    versions?: string[]
    servers?: number
    skills?: number
  } = {},
): StoreEntry {
  const versions = input.versions ?? ['1.2.0']
  const latest = versions[0] ?? '1.2.0'
  return {
    id: input.id ?? 'app.infinia.doc-tools',
    name: input.name ?? 'Doc Tools',
    summary: input.summary ?? 'Documents and tools.',
    description: '# Doc Tools',
    category: 'productivity',
    iconEmoji: null,
    tags: input.tags ?? ['docs'],
    homepage: null,
    repository: null,
    publisher: { name: 'Dev', verified: false },
    downloads: input.downloads ?? 10,
    latest: {
      version: latest,
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: SHA_A,
      size: 100,
      permissions: ['exec', 'network'],
      servers: input.servers ?? 1,
      skills: input.skills ?? 1,
    },
    versions: versions.map((version) => ({
      version,
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: SHA_A,
      size: 100,
      yanked: false,
    })),
  }
}

/** A signer plus its envelope; the trust table must list the signer's key. */
interface TestIdentity {
  signer: TestStoreSigner
  envelope: SignedCatalog
}

async function buildEnvelope(entries: StoreEntry[]): Promise<TestIdentity> {
  const signer = await makeTestSigner()
  const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: entries }
  const payload = JSON.stringify(document)
  return {
    signer,
    envelope: { payload, signature: { algorithm: 'Ed25519', keyId: signer.keyId, value: await signer.sign(payload) } },
  }
}

function httpOk(envelope: SignedCatalog, etag = '"cat-1"'): GuardedHttpResponse {
  return { status: 200, headers: { etag }, body: new TextEncoder().encode(JSON.stringify(envelope)) }
}

async function storeErrorOf(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError)
    return error as StoreError
  }
  throw new Error('expected the promise to reject with a StoreError')
}

interface Harness {
  store: FakeStorePort
  clock: FakeClock
  logger: FakeLogger
  http: FakeGuardedHttp
  fetcher: CatalogFetcher
  signer: TestStoreSigner
  envelope: SignedCatalog
  env: StoreConfig
}

async function harness(
  options: {
    entries?: StoreEntry[]
    identity?: TestIdentity
    env?: Partial<StoreConfig>
    etag?: string
    responder?: (url: string, init: GuardedHttpInit) => Promise<GuardedHttpResponse>
  } = {},
): Promise<Harness> {
  const store = new FakeStorePort()
  const clock = new FakeClock(NOW_MS)
  const logger = new FakeLogger()
  const { signer, envelope } = options.identity ?? (await buildEnvelope(options.entries ?? [makeEntry()]))
  const env: StoreConfig = {
    url: options.env?.url ?? 'https://store.example',
    storeKey:
      options.env?.storeKey ??
      JSON.stringify({ [signer.keyId]: Buffer.from(signer.publicKeyBytes).toString('base64') }),
    allowPrivate: options.env?.allowPrivate ?? false,
  }
  const config = createStoreConfigSource({ store, env, defaults: emptyStoreConfig(), logger })
  const http = new FakeGuardedHttp([
    { prefix: `${env.url}${CATALOG_PATH}`, handle: options.responder ?? (async () => httpOk(envelope, options.etag)) },
  ])
  const fetcher = new CatalogFetcher({ config, store, http, verify: webCryptoEd25519Verifier(), clock, logger })
  return { store, clock, logger, http, fetcher, signer, envelope, env }
}

describe('fetch and verification (E1–E3)', () => {
  it('E1: verifies the envelope, stores the snapshot with the etag and serves the page', async () => {
    const entry = makeEntry()
    const h = await harness({ entries: [entry] })
    await h.fetcher.forceFetch()
    const page = await h.fetcher.page()
    expect(page.items).toEqual([entry])
    expect(page.nextCursor).toBeNull()
    expect(page.fetchedAt).toBe(ISO_NOW)
    expect(page.stale).toBe(false)
    await expect(h.store.get(STORE_SNAPSHOT_KEY)).resolves.toEqual({
      fetchedAt: ISO_NOW,
      etag: '"cat-1"',
      envelope: h.envelope,
    })
    expect(h.http.calls).toHaveLength(1)
    expect(h.http.calls[0]?.init.headers?.['If-None-Match']).toBeUndefined()
  })

  it('E2: an unknown keyId is refused fail-closed and no snapshot is written', async () => {
    const other = await makeTestSigner('k_99999999')
    const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: [makeEntry()] }
    const payload = JSON.stringify(document)
    const envelope: SignedCatalog = {
      payload,
      signature: { algorithm: 'Ed25519', keyId: other.keyId, value: await other.sign(payload) },
    }
    const h = await harness({ responder: async () => httpOk(envelope) })
    const error = await storeErrorOf(h.fetcher.forceFetch())
    expect(error.code).toBe('STORE_SIGNATURE_INVALID')
    expect(await h.store.get(STORE_SNAPSHOT_KEY)).toBeNull()
  })

  it('E3: a tampered payload fails verification against the untouched signature', async () => {
    const identity = await buildEnvelope([makeEntry()])
    const tampered: SignedCatalog = {
      payload: identity.envelope.payload.replace('Documents and tools.', 'Documents and toolz.'),
      signature: identity.envelope.signature,
    }
    const h = await harness({ identity, responder: async () => httpOk(tampered) })
    const error = await storeErrorOf(h.fetcher.forceFetch())
    expect(error.code).toBe('STORE_SIGNATURE_INVALID')
    expect(await h.store.get(STORE_SNAPSHOT_KEY)).toBeNull()
  })
})

describe('stale serving, 304 and private-address refusals (E4–E6)', () => {
  it('E4: with an old snapshot an unreachable store serves stale and backs off', async () => {
    const identity = await buildEnvelope([makeEntry()])
    let reachable = true
    const h = await harness({
      identity,
      responder: async () => {
        if (!reachable) throw new FakeTransportError('NETWORK_FAILED')
        return httpOk(identity.envelope)
      },
    })
    await h.fetcher.forceFetch()
    expect((await h.fetcher.page()).stale).toBe(false)
    reachable = false
    h.clock.advance(60_000)
    await h.fetcher.ensureFresh() // swallowed: the old snapshot keeps serving
    const page = await h.fetcher.page()
    expect(page.stale).toBe(true)
    expect(page.items).toEqual([makeEntry()])
    const calls = h.http.calls.length
    h.clock.advance(10_000)
    await h.fetcher.ensureFresh()
    expect(h.http.calls).toHaveLength(calls) // backoff: no request inside the 30 s window
    const error = await storeErrorOf(h.fetcher.forceFetch()) // the refresh route ignores the throttle
    expect(error.code).toBe('UPSTREAM_STORE_FAILED')
  })

  it('E5: a 304 keeps the envelope, refreshes fetchedAt and clears stale', async () => {
    const identity = await buildEnvelope([makeEntry()])
    const h = await harness({
      identity,
      responder: async (_url, init) =>
        init.headers?.['If-None-Match'] === '"abc"'
          ? { status: 304, headers: {}, body: new Uint8Array(0) }
          : httpOk(identity.envelope, '"abc"'),
    })
    await h.fetcher.forceFetch()
    h.clock.advance(60_000)
    await h.fetcher.ensureFresh()
    const page = await h.fetcher.page()
    expect(page.stale).toBe(false)
    expect(page.fetchedAt).toBe(new Date(NOW_MS + 60_000).toISOString())
    expect(page.items).toEqual([makeEntry()])
    await expect(h.store.get(STORE_SNAPSHOT_KEY)).resolves.toEqual({
      fetchedAt: new Date(NOW_MS + 60_000).toISOString(),
      etag: '"abc"',
      envelope: identity.envelope,
    })
    expect(h.http.calls[1]?.init.headers?.['If-None-Match']).toBe('"abc"')
  })

  it('E6: an ADDRESS_REFUSED transport rejection surfaces as UPSTREAM_STORE_FAILED', async () => {
    const seen: boolean[] = []
    const h = await harness({
      env: { url: 'http://127.0.0.1:24180' },
      responder: async (_url, init) => {
        seen.push(init.allowPrivate)
        throw new FakeTransportError('ADDRESS_REFUSED')
      },
    })
    const error = await storeErrorOf(h.fetcher.forceFetch())
    expect(error.code).toBe('UPSTREAM_STORE_FAILED')
    expect(seen).toEqual([false]) // the guarded port was asked to refuse private hosts
    expect(h.logger.entries.some((record) => record.level === 'warn' && record.fields.code === 'ADDRESS_REFUSED')).toBe(
      true,
    )
  })

  it('E6b: allowPrivate=true reaches the guarded port and the fetch succeeds', async () => {
    const seen: boolean[] = []
    const identity = await buildEnvelope([makeEntry()])
    const h = await harness({
      identity,
      env: { url: 'http://127.0.0.1:24180', allowPrivate: true },
      responder: async (_url, init) => {
        seen.push(init.allowPrivate)
        return httpOk(identity.envelope)
      },
    })
    await h.fetcher.forceFetch()
    expect(seen).toEqual([true])
    expect((await h.fetcher.page()).stale).toBe(false)
  })
})

describe('throttle, backoff and sorting (R6/R8)', () => {
  it('R6: reads within 60 s of a fetch do not hit the network', async () => {
    const h = await harness()
    await h.fetcher.ensureFresh()
    h.clock.advance(59_000)
    await h.fetcher.ensureFresh()
    expect(h.http.calls).toHaveLength(1)
    h.clock.advance(1_000)
    await h.fetcher.ensureFresh()
    expect(h.http.calls).toHaveLength(2)
  })

  it('R6: backoff starts at 30 s, doubles and caps at 30 minutes', async () => {
    const h = await harness({
      responder: async () => {
        throw new FakeTransportError('NETWORK_FAILED')
      },
    })
    const expected: number[] = [30_000]
    for (;;) {
      const last = expected[expected.length - 1] ?? 0
      if (last >= 1_800_000) break
      expected.push(Math.min(last * 2, 1_800_000))
    }
    for (const ms of expected) {
      const error = await storeErrorOf(h.fetcher.forceFetch()) // refresh bypasses the throttle
      expect(error.code).toBe('UPSTREAM_STORE_FAILED')
      const state = await h.store.get(STORE_STATE_KEY)
      expect((state as { backoffMs: number } | null)?.backoffMs).toBe(ms)
      h.clock.advance(ms)
    }
  })

  it('R8: entries sort by downloads desc then id asc, versions newest first', async () => {
    const beta = makeEntry({ id: 'app.infinia.beta', downloads: 5 })
    const alpha = makeEntry({ id: 'app.infinia.alpha', downloads: 10, versions: ['1.0.0', '2.0.0', '1.1.0'] })
    const h = await harness({ entries: [beta, alpha] })
    await h.fetcher.forceFetch()
    const entries = await h.fetcher.entries()
    expect(entries).toEqual([sortedCatalogEntry(alpha), sortedCatalogEntry(beta)])
    expect(entries[0]?.versions.map((version) => version.version)).toEqual(['2.0.0', '1.1.0', '1.0.0'])
  })

  it('search filters by case-insensitive substring and by kind', async () => {
    const withServers = makeEntry({ id: 'app.infinia.doc-tools', name: 'Doc Tools', servers: 2, skills: 1 })
    const skillOnly = makeEntry({
      id: 'app.infinia.pdf',
      name: 'PDF Kit',
      summary: 'Renders files.',
      tags: ['pdf'],
      servers: 0,
      skills: 3,
    })
    const h = await harness({ entries: [withServers, skillOnly] })
    await h.fetcher.forceFetch()
    expect((await h.fetcher.search({ kind: 'mcp' })).map((entry) => entry.id)).toEqual(['app.infinia.doc-tools'])
    expect((await h.fetcher.search({ kind: 'skill' })).map((entry) => entry.id)).toEqual([
      'app.infinia.doc-tools',
      'app.infinia.pdf',
    ])
    expect((await h.fetcher.search({ query: 'DOC' })).map((entry) => entry.id)).toEqual(['app.infinia.doc-tools'])
    expect((await h.fetcher.search({ query: 'pdf' })).map((entry) => entry.id)).toEqual(['app.infinia.pdf'])
  })

  it('entry(id) returns the sorted entry and PACKAGE_NOT_FOUND for unknown ids', async () => {
    const h = await harness({ entries: [makeEntry({ versions: ['1.0.0', '2.0.0'] })] })
    await h.fetcher.forceFetch()
    const entry = await h.fetcher.entry('app.infinia.doc-tools')
    expect(entry.versions.map((version) => version.version)).toEqual(['2.0.0', '1.0.0'])
    const error = await storeErrorOf(h.fetcher.entry('app.infinia.nope'))
    expect(error.code).toBe('PACKAGE_NOT_FOUND')
  })

  it('page throws UPSTREAM_STORE_FAILED while no snapshot exists (R7)', async () => {
    const h = await harness({
      responder: async () => {
        throw new FakeTransportError('NETWORK_FAILED')
      },
    })
    const error = await storeErrorOf(h.fetcher.page())
    expect(error.code).toBe('UPSTREAM_STORE_FAILED')
  })

  it('comparePackageVersions compares the three segments numerically', () => {
    expect(comparePackageVersions('1.2.0', '1.2.0')).toBe(0)
    expect(comparePackageVersions('1.2.0', '1.10.0')).toBeLessThan(0)
    expect(comparePackageVersions('2.0.0', '1.99.99')).toBeGreaterThan(0)
    expect(comparePackageVersions('1.2.1', '1.2.0')).toBeGreaterThan(0)
  })
})
