import { describe, expect, it } from 'vitest'

import {
  CATALOG_PATH,
  CatalogFetcher,
  FakeGuardedHttp,
  PackageError,
  PluginStoreService,
  buildIpk,
  createStoreConfigSource,
  emptyStoreConfig,
  inspectIpk,
  makeTestSigner,
  webCryptoEd25519Verifier,
  webSha256,
} from '@infinia/v2-agent'
import type { InstallerLike } from '@infinia/v2-agent'
import type {
  CatalogDocument,
  Event,
  InstallPreview,
  InstalledRecord,
  LocalInspection,
  Sha256,
  SignedCatalog,
  StoreEntry,
} from '@infinia/v2-protocol'
import { FakeClock, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { createApp } from '../app.js'

/**
 * S-12 route contract for the install half (specs/store R9–R14, card R10.17):
 * the real `PluginStoreService` over a ledger double that keeps the R18
 * integrity comparison, the dev/version conflicts and the `store.changed`
 * frames. E8 walks the two-step install through the routes (202 → 201 with a
 * single download), E9 the integrity refusal (422), E10 the version/dev
 * conflicts (409), E11 the update check and update, E12 the uninstall (204),
 * E13 the local package with its three refusals — plus invalid path
 * parameters (400) and the missing bearer token (401).
 */

const TOKEN = 'test-token'
const ISO_NOW = '2026-12-01T00:00:00.000Z'
const NOW_MS = Date.parse(ISO_NOW)
const ORIGIN = 'https://store.example'
const PACKAGE_ID = 'app.infinia.doc-tools'
const LOCAL_PATH = '/tmp/x/app.infinia.doc-tools-1.2.0.ipk'
const WRITER_MJS = 'export const hello = "writer"\n'
const DOC_SKILL = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'

/** A valid two-server / one-skill package (E1 of specs/packages). */
function packageBytes(version = '1.2.0'): Uint8Array {
  const manifest = {
    kind: 'infinia-plugin',
    specVersion: 1,
    id: PACKAGE_ID,
    name: 'Doc Tools',
    description: 'Docs.',
    version,
    mcpServers: [
      { name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', args: ['--quiet'] },
      { name: 'remote', transport: 'http', url: 'https://api.example.com/mcp' },
    ],
    skills: [{ path: 'skills/doc-writer' }],
  }
  return buildIpk({
    'plugin.json': JSON.stringify(manifest),
    'mcp/writer.mjs': WRITER_MJS,
    'skills/doc-writer/SKILL.md': DOC_SKILL,
  })
}

/**
 * Ledger double with the installer's observable contract: the R18 catalog
 * comparison, the dev and version conflicts, the ledger and one
 * `store.changed` frame per mutation (R14).
 */
class FakeInstaller implements InstallerLike {
  readonly devPackageIds = new Set<string>()
  private readonly ledger: InstalledRecord[] = []
  private seq = 0

  constructor(
    private readonly sha256: Sha256,
    private readonly publish?: (event: Event) => void,
  ) {}

  async install(input: Parameters<InstallerLike['install']>[0]): Promise<InstalledRecord> {
    const inspection = await inspectIpk(input.bytes, { sha256: this.sha256 })
    if (
      input.expect !== null &&
      (inspection.manifest.id !== input.expect.id ||
        inspection.manifest.version !== input.expect.version ||
        inspection.sha256 !== input.expect.sha256)
    ) {
      throw new PackageError('PACKAGE_INTEGRITY_FAILED', 'downloaded bytes do not match the catalog entry')
    }
    if (this.devPackageIds.has(inspection.manifest.id)) {
      throw new PackageError('PACKAGE_DEV_CONFLICT', `package '${inspection.manifest.id}' is registered for development`)
    }
    const existing = this.ledger.find((record) => record.packageId === inspection.manifest.id)
    if (existing !== undefined && existing.version === inspection.manifest.version) {
      throw new PackageError('PACKAGE_VERSION_CONFLICT', `version '${inspection.manifest.version}' is already installed`)
    }
    const record: InstalledRecord = {
      packageId: inspection.manifest.id,
      version: inspection.manifest.version,
      name: inspection.manifest.name,
      source: input.source,
      installedAt: ISO_NOW,
      sha256: inspection.sha256,
      servers: inspection.servers.map((server) => ({ id: server.id, name: server.name })),
      skills: inspection.skills,
    }
    if (existing !== undefined) this.ledger[this.ledger.indexOf(existing)] = record
    else this.ledger.push(record)
    this.publish?.({
      seq: (this.seq += 1),
      ts: ISO_NOW,
      sessionId: '',
      turnId: null,
      type: 'store.changed',
      payload: {
        kind: existing !== undefined ? 'updated' : 'installed',
        packageId: record.packageId,
        version: record.version,
      },
    })
    return record
  }

  async uninstall(packageId: string): Promise<void> {
    const index = this.ledger.findIndex((record) => record.packageId === packageId)
    if (index === -1) throw new PackageError('PACKAGE_NOT_FOUND', `package '${packageId}' is not installed`)
    this.ledger.splice(index, 1)
    this.publish?.({
      seq: (this.seq += 1),
      ts: ISO_NOW,
      sessionId: '',
      turnId: null,
      type: 'store.changed',
      payload: { kind: 'uninstalled', packageId, version: null },
    })
  }

  async installed(): Promise<InstalledRecord[]> {
    return [...this.ledger]
  }

  /** Seeds the ledger directly (the "already installed" side of E10–E12). */
  seed(record: InstalledRecord): void {
    this.ledger.push(record)
  }
}

interface World {
  app: FastifyInstance
  installer: FakeInstaller
  http: FakeGuardedHttp
  frames: Event[]
  sha: Sha256
}

async function world(options: { versions?: string[]; downloadBytes?: Uint8Array } = {}): Promise<World> {
  const versions = options.versions ?? ['1.2.0']
  const clock = new FakeClock(NOW_MS)
  const logger = new FakeLogger()
  const store = new FakeStorePort()
  const sha = webSha256
  const bytesByVersion = new Map(versions.map((version) => [version, packageBytes(version)]))
  const latest = versions[0] ?? '1.2.0'
  const latestBytes = bytesByVersion.get(latest) ?? new Uint8Array(0)
  const entry: StoreEntry = {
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
      version: latest,
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: await sha(latestBytes),
      size: latestBytes.byteLength,
      permissions: ['exec', 'network'],
      servers: 2,
      skills: 1,
    },
    versions: await Promise.all(
      versions.map(async (version) => {
        const bytes = bytesByVersion.get(version) ?? new Uint8Array(0)
        return { version, publishedAt: ISO_NOW, changelog: null, sha256: await sha(bytes), size: bytes.byteLength, yanked: false }
      }),
    ),
  }
  const signer = await makeTestSigner()
  const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: [entry] }
  const payload = JSON.stringify(document)
  const envelope: SignedCatalog = {
    payload,
    signature: { algorithm: 'Ed25519', keyId: signer.keyId, value: await signer.sign(payload) },
  }
  const config = createStoreConfigSource({
    store,
    env: {
      url: ORIGIN,
      storeKey: JSON.stringify({ [signer.keyId]: Buffer.from(signer.publicKeyBytes).toString('base64') }),
      allowPrivate: false,
    },
    defaults: emptyStoreConfig(),
    logger,
  })
  const http = new FakeGuardedHttp([
    {
      prefix: `${ORIGIN}${CATALOG_PATH}`,
      handle: async () => ({
        status: 200,
        headers: { etag: '"cat-1"' },
        body: new TextEncoder().encode(JSON.stringify(envelope)),
      }),
    },
    {
      prefix: `${ORIGIN}/api/v1/store/packages`,
      handle: async (url) => {
        if (options.downloadBytes !== undefined) return { status: 200, headers: {}, body: options.downloadBytes }
        const version = url.split('/versions/')[1]?.replace('/download', '') ?? ''
        const bytes = bytesByVersion.get(version)
        if (bytes === undefined) return { status: 404, headers: {}, body: new Uint8Array(0) }
        return { status: 200, headers: {}, body: bytes }
      },
    },
  ])
  const fetcher = new CatalogFetcher({ config, store, http, verify: webCryptoEd25519Verifier(), clock, logger })
  const frames: Event[] = []
  const installer = new FakeInstaller(sha, (event) => frames.push(event))
  const service = new PluginStoreService({
    catalog: fetcher,
    http,
    installer,
    readLocalFile: async (path) => {
      if (path !== LOCAL_PATH) throw new Error(`ENOENT: ${path}`)
      return packageBytes()
    },
    sha256: sha,
    clock,
    logger,
  })
  const app = createApp({
    token: TOKEN,
    replay: async () => [],
    subscribe: () => () => {},
    store: { catalog: fetcher, store: service, config },
  })
  return { app, installer, http, frames, sha }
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

function installUrl(id: string, version: string): string {
  return `/api/v1/store/packages/${id}/versions/${version}/install`
}

function recordOf(version: string, sha: string): InstalledRecord {
  return {
    packageId: PACKAGE_ID,
    version,
    name: 'Doc Tools',
    source: 'store',
    installedAt: ISO_NOW,
    sha256: sha,
    servers: [{ id: 'doc-tools-writer', name: 'writer' }],
    skills: ['doc-tools-doc-writer'],
  }
}

describe('store install routes (S-12 R9–R14)', () => {
  it('E8 preview (202) downloads exactly once; confirm (201) installs from the cache and publishes store.changed', async () => {
    const w = await world()
    const downloads = () => w.http.calls.filter((entry) => entry.url.includes('/download')).length
    const previewRes = await call(w.app, 'POST', installUrl(PACKAGE_ID, 'latest'), {})
    expect(previewRes.statusCode).toBe(202)
    const preview = previewRes.json() as InstallPreview
    expect(preview.entry.id).toBe(PACKAGE_ID)
    expect(preview.installed).toBeNull()
    expect(preview.permissions).toEqual(['exec', 'network'])
    expect(await w.installer.installed()).toEqual([])
    expect(downloads()).toBe(1)

    const confirmRes = await call(w.app, 'POST', installUrl(PACKAGE_ID, 'latest'), { confirm: true })
    expect(confirmRes.statusCode).toBe(201)
    expect(confirmRes.json()).toMatchObject({ packageId: PACKAGE_ID, version: '1.2.0', source: 'store' })
    expect(await w.installer.installed()).toHaveLength(1)
    expect(downloads()).toBe(1) // the confirm reused the cached bytes (R9)
    expect(w.frames).toEqual([
      {
        seq: 1,
        ts: ISO_NOW,
        sessionId: '',
        turnId: null,
        type: 'store.changed',
        payload: { kind: 'installed', packageId: PACKAGE_ID, version: '1.2.0' },
      },
    ])
  })

  it('E9 confirm with bytes that do not match the catalog sha answers 422 PACKAGE_INTEGRITY_FAILED, cleanly', async () => {
    const w = await world({ downloadBytes: packageBytes('9.9.9') })
    const res = await call(w.app, 'POST', installUrl(PACKAGE_ID, 'latest'), { confirm: true })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: 'PACKAGE_INTEGRITY_FAILED' } })
    expect(await w.installer.installed()).toEqual([])
    expect(w.frames).toEqual([])
  })

  it('E10 reinstalling the installed version and a dev-registered id each answer 409', async () => {
    const w = await world()
    w.installer.seed(recordOf('1.2.0', await w.sha(packageBytes())))
    const versionClash = await call(w.app, 'POST', installUrl(PACKAGE_ID, '1.2.0'), { confirm: true })
    expect(versionClash.statusCode).toBe(409)
    expect(versionClash.json()).toMatchObject({ error: { code: 'PACKAGE_VERSION_CONFLICT' } })
    w.installer.devPackageIds.add(PACKAGE_ID)
    const devClash = await call(w.app, 'POST', installUrl(PACKAGE_ID, '1.2.0'), { confirm: true })
    expect(devClash.statusCode).toBe(409)
    expect(devClash.json()).toMatchObject({ error: { code: 'PACKAGE_DEV_CONFLICT' } })
    expect(w.frames).toEqual([])
  })

  it('E11 installed lists 1.2.0, check reports 1.3.0, the install updates and the next check is empty', async () => {
    const w = await world({ versions: ['1.3.0', '1.2.0'] })
    w.installer.seed(recordOf('1.2.0', await w.sha(packageBytes('1.2.0'))))
    const list = await call(w.app, 'GET', '/api/v1/store/installed')
    expect(list.statusCode).toBe(200)
    expect(list.json()).toMatchObject({ items: [{ packageId: PACKAGE_ID, version: '1.2.0' }], nextCursor: null })
    const check = await call(w.app, 'POST', '/api/v1/store/check')
    expect(check.statusCode).toBe(200)
    expect(check.json()).toEqual({
      items: [{ packageId: PACKAGE_ID, name: 'Doc Tools', installedVersion: '1.2.0', latestVersion: '1.3.0' }],
    })
    const update = await call(w.app, 'POST', installUrl(PACKAGE_ID, 'latest'), { confirm: true })
    expect(update.statusCode).toBe(201)
    expect(update.json()).toMatchObject({ version: '1.3.0' })
    expect(w.frames.at(-1)).toMatchObject({ type: 'store.changed', payload: { kind: 'updated', version: '1.3.0' } })
    expect((await call(w.app, 'POST', '/api/v1/store/check')).json()).toEqual({ items: [] })
  })

  it('E12 uninstall answers 204, empties the ledger and publishes the uninstalled frame; unknown ids 404', async () => {
    const w = await world()
    w.installer.seed(recordOf('1.2.0', await w.sha(packageBytes())))
    const removed = await call(w.app, 'DELETE', `/api/v1/store/packages/${PACKAGE_ID}`)
    expect(removed.statusCode).toBe(204)
    expect(removed.body).toBe('')
    expect(await w.installer.installed()).toEqual([])
    expect(w.frames).toEqual([
      {
        seq: 1,
        ts: ISO_NOW,
        sessionId: '',
        turnId: null,
        type: 'store.changed',
        payload: { kind: 'uninstalled', packageId: PACKAGE_ID, version: null },
      },
    ])
    const unknown = await call(w.app, 'DELETE', '/api/v1/store/packages/app.infinia.nope')
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json()).toMatchObject({ error: { code: 'PACKAGE_NOT_FOUND' } })
  })

  it('E13 a local file previews (202), confirms as local (201), and the three refusals land in order', async () => {
    const w = await world()
    const bytes = packageBytes()
    const previewRes = await call(w.app, 'POST', '/api/v1/store/local', { path: LOCAL_PATH })
    expect(previewRes.statusCode).toBe(202)
    const preview = previewRes.json() as LocalInspection
    expect(preview.entry).toEqual({
      id: PACKAGE_ID,
      name: 'Doc Tools',
      description: 'Docs.',
      version: '1.2.0',
      permissions: ['exec', 'network'],
      servers: 2,
      skills: 1,
    })
    expect(preview.sha256).toBe(await w.sha(bytes))
    expect(preview.size).toBe(bytes.byteLength)
    expect(preview.path).toBe(LOCAL_PATH)
    expect(await w.installer.installed()).toEqual([])

    const confirmRes = await call(w.app, 'POST', '/api/v1/store/local', { path: LOCAL_PATH, confirm: true })
    expect(confirmRes.statusCode).toBe(201)
    expect(confirmRes.json()).toMatchObject({ packageId: PACKAGE_ID, source: 'local' })

    const missing = await call(w.app, 'POST', '/api/v1/store/local', {})
    expect(missing.statusCode).toBe(400)
    expect(missing.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
    const relative = await call(w.app, 'POST', '/api/v1/store/local', { path: 'relative.ipk' })
    expect(relative.statusCode).toBe(400)
    expect(relative.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'path' } } })
    const unreadable = await call(w.app, 'POST', '/api/v1/store/local', { path: '/tmp/nope.ipk' })
    expect(unreadable.statusCode).toBe(404)
    expect(unreadable.json()).toMatchObject({ error: { code: 'PACKAGE_NOT_FOUND' } })
    expect(await w.installer.installed()).toHaveLength(1) // only the confirmed local record
  })

  it('invalid install path parameters answer 400 INVALID_BODY at "id" / "version"', async () => {
    const w = await world()
    const badId = await call(w.app, 'POST', installUrl('nope', 'latest'), {})
    expect(badId.statusCode).toBe(400)
    expect(badId.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'id' } } })
    const badVersion = await call(w.app, 'POST', installUrl(PACKAGE_ID, '1.0'), {})
    expect(badVersion.statusCode).toBe(400)
    expect(badVersion.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'version' } } })
    expect(w.http.calls).toEqual([]) // refused before any store traffic
  })

  it('answers 401 UNAUTHORIZED without a bearer token (host-wide R1)', async () => {
    const w = await world()
    const res = await w.app.inject({ method: 'POST', url: '/api/v1/store/local', payload: { path: LOCAL_PATH } })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })
})
