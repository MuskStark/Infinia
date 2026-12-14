import { describe, expect, it } from 'vitest'

import {
  CATALOG_PATH,
  CatalogFetcher,
  FakeGuardedHttp,
  FakeTransportError,
  PluginStoreService,
  createStoreConfigSource,
  emptyStoreConfig,
  makeTestSigner,
  webCryptoEd25519Verifier,
  webSha256,
} from '@infinia/v2-agent'
import type { TestStoreSigner } from '@infinia/v2-agent'
import type {
  CatalogDocument,
  CatalogPage,
  GuardedHttpInit,
  GuardedHttpResponse,
  InstalledRecord,
  SignedCatalog,
  StoreConfig,
  StoreEntry,
} from '@infinia/v2-protocol'
import { FakeClock, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { createApp } from '../app.js'

/**
 * S-12 route contract for the store catalog half (specs/store 接口表「本地宿主」,
 * card R10.17): the real `CatalogFetcher` and `PluginStoreService` behind
 * `createApp`'s bearer auth. E1–E7 run through the routes — fetch+verify,
 * unknown key, tampering, stale serving, 304, the private-host refusal and
 * the four config-validation cases — plus a `kind=bad` query and the missing
 * bearer token. The fake guarded port stands in for the adapter; its refusal
 * (E6) models the private-address enforcement that lives there (R2).
 */

const TOKEN = 'test-token'
const ISO_NOW = '2026-12-01T00:00:00.000Z'
const ORIGIN = 'https://store.example'
const ETAG = '"cat-1"'
const PACKAGE_ID = 'app.infinia.doc-tools'
const SHA_HEX = 'ab'.repeat(32)

/** A schema-valid catalog entry (two servers, one skill → both permissions). */
function entry(): StoreEntry {
  return {
    id: PACKAGE_ID,
    name: 'Doc Tools',
    summary: 'Documents and tools.',
    description: '# Doc Tools',
    category: 'productivity',
    iconEmoji: null,
    tags: ['docs'],
    homepage: null,
    repository: null,
    publisher: { name: 'Dev', verified: false },
    downloads: 10,
    latest: {
      version: '1.2.0',
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: SHA_HEX,
      size: 1024,
      permissions: ['exec', 'network'],
      servers: 2,
      skills: 1,
    },
    versions: [{ version: '1.2.0', publishedAt: ISO_NOW, changelog: null, sha256: SHA_HEX, size: 1024, yanked: false }],
  }
}

async function signedEnvelope(signer: TestStoreSigner, document: CatalogDocument): Promise<SignedCatalog> {
  const payload = JSON.stringify(document)
  return { payload, signature: { algorithm: 'Ed25519', keyId: signer.keyId, value: await signer.sign(payload) } }
}

/** The installer never runs in the catalog tests; the ledger reads as empty. */
const unusedInstaller = {
  install: async (): Promise<InstalledRecord> => {
    throw new Error('no install in catalog tests')
  },
  uninstall: async (): Promise<void> => {
    throw new Error('no uninstall in catalog tests')
  },
  installed: async (): Promise<InstalledRecord[]> => [],
}

interface World {
  app: FastifyInstance
  store: FakeStorePort
  clock: FakeClock
  http: FakeGuardedHttp
  /** Flip to make the catalog route refuse from now on (E4). */
  refuse: { enabled: boolean }
}

async function world(
  options: {
    origin?: string
    /** Signs the envelope with a key outside the trust table (E2). */
    foreignSigner?: boolean
    /** Corrupts the payload after signing (E3). */
    tamper?: boolean
    /** The catalog route always refuses with this transport code (E6). */
    refuseWith?: string
    etag?: string
    env?: Partial<StoreConfig>
  } = {},
): Promise<World> {
  const origin = options.origin ?? ORIGIN
  const etag = options.etag ?? ETAG
  const clock = new FakeClock(Date.parse(ISO_NOW))
  const logger = new FakeLogger()
  const store = new FakeStorePort()
  const trusted = await makeTestSigner()
  const signer = options.foreignSigner === true ? await makeTestSigner('k_ffffffff') : trusted
  const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: [entry()] }
  const envelope = await signedEnvelope(signer, document)
  if (options.tamper === true) envelope.payload = envelope.payload.replace('"Doc Tools"', '"Doc Toolz"')
  const env: StoreConfig = {
    url: origin,
    storeKey: JSON.stringify({ [trusted.keyId]: Buffer.from(trusted.publicKeyBytes).toString('base64') }),
    allowPrivate: false,
    ...options.env,
  }
  const config = createStoreConfigSource({ store, env, defaults: emptyStoreConfig(), logger })
  const refuse = { enabled: options.refuseWith !== undefined }
  const http = new FakeGuardedHttp([
    {
      prefix: `${origin}${CATALOG_PATH}`,
      handle: async (_url: string, init: GuardedHttpInit): Promise<GuardedHttpResponse> => {
        if (refuse.enabled) throw new FakeTransportError(options.refuseWith ?? 'NETWORK_FAILED')
        if (init.headers?.['If-None-Match'] === etag) return { status: 304, headers: {}, body: new Uint8Array(0) }
        return { status: 200, headers: { etag }, body: new TextEncoder().encode(JSON.stringify(envelope)) }
      },
    },
  ])
  const fetcher = new CatalogFetcher({ config, store, http, verify: webCryptoEd25519Verifier(), clock, logger })
  const service = new PluginStoreService({
    catalog: fetcher,
    http,
    installer: unusedInstaller,
    readLocalFile: async () => {
      throw new Error('no local packages in catalog tests')
    },
    sha256: webSha256,
    clock,
    logger,
  })
  const app = createApp({
    token: TOKEN,
    replay: async () => [],
    subscribe: () => () => {},
    store: { catalog: fetcher, store: service, config },
  })
  return { app, store, clock, http, refuse }
}

async function call(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  payload?: Record<string, unknown>,
): Promise<{ statusCode: number; body: string; json: () => unknown }> {
  const res = await app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${TOKEN}` },
    ...(payload === undefined ? {} : { payload }),
  })
  return { statusCode: res.statusCode, body: res.body, json: () => res.json() }
}

describe('store catalog routes (S-12 本地宿主)', () => {
  it('E1 fetches, verifies and serves the page; the snapshot stores the envelope + ETag and later requests revalidate', async () => {
    const w = await world()
    const first = await call(w.app, 'GET', '/api/v1/store/catalog')
    expect(first.statusCode).toBe(200)
    const page = first.json() as CatalogPage
    expect(page.items.map((item) => item.id)).toEqual([PACKAGE_ID])
    expect(page.stale).toBe(false)
    expect(page.fetchedAt).toBe(ISO_NOW)
    expect(page.nextCursor).toBeNull()
    const snapshot = await w.store.get('store/snapshot')
    expect(snapshot).toMatchObject({ fetchedAt: ISO_NOW, etag: ETAG })
    expect(w.http.calls[0]?.init.headers?.['If-None-Match']).toBeUndefined()

    // The throttle has passed: the next read revalidates with the stored ETag.
    w.clock.advance(60_000)
    const second = await call(w.app, 'GET', '/api/v1/store/catalog')
    expect(second.statusCode).toBe(200)
    expect(w.http.calls[1]?.init.headers?.['If-None-Match']).toBe(ETAG)
    expect((second.json() as CatalogPage).items.map((item) => item.id)).toEqual([PACKAGE_ID])
  })

  it('E2 an envelope signed by an unknown key answers 502 STORE_SIGNATURE_INVALID and writes no snapshot', async () => {
    const w = await world({ foreignSigner: true })
    const res = await call(w.app, 'GET', '/api/v1/store/catalog')
    expect(res.statusCode).toBe(502)
    expect(res.json()).toMatchObject({ error: { code: 'STORE_SIGNATURE_INVALID' } })
    expect(await w.store.get('store/snapshot')).toBeNull()
  })

  it('E3 a tampered payload answers 502 STORE_SIGNATURE_INVALID', async () => {
    const w = await world({ tamper: true })
    const res = await call(w.app, 'GET', '/api/v1/store/catalog')
    expect(res.statusCode).toBe(502)
    expect(res.json()).toMatchObject({ error: { code: 'STORE_SIGNATURE_INVALID' } })
  })

  it('E4 with an old snapshot a refused fetch serves stale, backs off without requests, and refresh answers 502', async () => {
    const w = await world()
    expect((await call(w.app, 'GET', '/api/v1/store/catalog')).statusCode).toBe(200)
    w.clock.advance(60_000) // past the throttle
    w.refuse.enabled = true
    const stale = await call(w.app, 'GET', '/api/v1/store/catalog')
    expect(stale.statusCode).toBe(200)
    const page = stale.json() as CatalogPage
    expect(page.stale).toBe(true)
    expect(page.items.map((item) => item.id)).toEqual([PACKAGE_ID])
    const requestsAfterFailure = w.http.calls.length
    w.clock.advance(10_000) // inside the 30 s backoff: no network attempt
    expect((await call(w.app, 'GET', '/api/v1/store/catalog')).statusCode).toBe(200)
    expect(w.http.calls.length).toBe(requestsAfterFailure)
    const refresh = await call(w.app, 'POST', '/api/v1/store/refresh')
    expect(refresh.statusCode).toBe(502)
    expect(refresh.json()).toMatchObject({ error: { code: 'UPSTREAM_STORE_FAILED' } })
  })

  it('E5 a 304 refresh keeps the content, updates fetchedAt and clears stale', async () => {
    const w = await world({ etag: '"abc"' })
    const first = (await call(w.app, 'GET', '/api/v1/store/catalog')).json() as CatalogPage
    expect(first.fetchedAt).toBe(ISO_NOW)
    w.clock.advance(60_000)
    const second = (await call(w.app, 'GET', '/api/v1/store/catalog')).json() as CatalogPage
    expect(second.fetchedAt).toBe('2026-12-01T00:01:00.000Z')
    expect(second.items).toEqual(first.items)
    expect(second.stale).toBe(false)
  })

  it('E6 a loopback origin is refused without a snapshot; allowPrivate lets it through', async () => {
    const refused = await world({ origin: 'http://127.0.0.1:24180', refuseWith: 'ADDRESS_REFUSED' })
    const res = await call(refused.app, 'GET', '/api/v1/store/catalog')
    expect(res.statusCode).toBe(502)
    expect(res.json()).toMatchObject({ error: { code: 'UPSTREAM_STORE_FAILED' } })

    const allowed = await world({ origin: 'http://127.0.0.1:24180', env: { allowPrivate: true } })
    const open = await call(allowed.app, 'GET', '/api/v1/store/catalog')
    expect(open.statusCode).toBe(200)
    expect((open.json() as CatalogPage).stale).toBe(false)
  })

  it('E7 the four invalid config patches answer 400 INVALID_BODY at the right path and change nothing', async () => {
    const w = await world()
    const cases: Array<{ payload: Record<string, unknown>; path: string }> = [
      { payload: { url: '127.0.0.1:24180' }, path: 'url' },
      { payload: { url: 'https://a.example/x' }, path: 'url' },
      { payload: { storeKey: 'not json' }, path: 'storeKey' },
      { payload: { storeKey: '{"k":"tooshort"}' }, path: 'storeKey' },
    ]
    for (const item of cases) {
      const res = await call(w.app, 'PATCH', '/api/v1/store/config', item.payload)
      expect(res.statusCode).toBe(400)
      expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: item.path } } })
    }
    const unchanged = await call(w.app, 'GET', '/api/v1/store/config')
    expect(unchanged.statusCode).toBe(200)
    expect(unchanged.json()).toEqual({ url: '', storeKey: '', allowPrivate: false })
  })

  it('GET and PATCH /store/config round-trip the shared configuration', async () => {
    const w = await world()
    const initial = await call(w.app, 'GET', '/api/v1/store/config')
    expect(initial.statusCode).toBe(200)
    expect(initial.json()).toEqual({ url: '', storeKey: '', allowPrivate: false })
    const patched = await call(w.app, 'PATCH', '/api/v1/store/config', { url: 'https://selfhosted.example' })
    expect(patched.statusCode).toBe(200)
    expect(patched.json()).toEqual({ url: 'https://selfhosted.example', storeKey: '', allowPrivate: false })
    expect((await call(w.app, 'GET', '/api/v1/store/config')).json()).toEqual(patched.json())
  })

  it('a kind outside the two enums answers 400 INVALID_QUERY at "kind"', async () => {
    const w = await world()
    const res = await call(w.app, 'GET', '/api/v1/store/catalog?kind=bad')
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_QUERY', details: { path: 'kind' } } })
  })

  it('answers 401 UNAUTHORIZED without a bearer token (host-wide R1)', async () => {
    const w = await world()
    const res = await w.app.inject({ method: 'GET', url: '/api/v1/store/catalog' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })
})
