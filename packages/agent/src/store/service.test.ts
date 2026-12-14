import {
  FakeClock,
  FakeLogger,
  FakeStorePort,
  type CatalogDocument,
  type InstalledRecord,
  type LocalInstallBody,
  type Sha256,
  type SignedCatalog,
  type StoreConfig,
  type StoreEntry,
} from '@infinia/v2-protocol'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { CATALOG_PATH, CatalogFetcher } from './catalog.js'
import { createStoreConfigSource, emptyStoreConfig } from './config.js'
import { StoreError } from './errors.js'
import { PackageError } from '../packages/errors.js'
import { inspectIpk } from '../packages/ipk.js'
import { PluginStoreService, type InstallerLike, type StoreInstallResult } from './service.js'
import {
  FakeGuardedHttp,
  FakeTransportError,
  makeTestSigner,
  webCryptoEd25519Verifier,
  type TestStoreSigner,
} from './testing.js'

/**
 * The install flow (specs/store R9–R14, examples E8–E13): the two-step
 * install with the R9 byte cache, the installer's refusals passing through,
 * the update check (R11), the uninstall (R13) and the local-package route
 * with its E13 refusals. The installer is an in-memory double with the R18
 * comparison; inspection runs the real `inspectIpk` over `fflate` packages.
 */

const ISO_NOW = '2026-12-01T00:00:00.000Z'
const NOW_MS = Date.parse(ISO_NOW)
const ORIGIN = 'https://store.example'
const PACKAGE_ID = 'app.infinia.doc-tools'
const LOCAL_PATH = '/tmp/x/app.infinia.doc-tools-1.2.0.ipk'
const MANIFEST = {
  kind: 'infinia-plugin',
  specVersion: 1,
  id: PACKAGE_ID,
  name: 'Doc Tools',
  description: 'Documentation tools.',
  version: '1.2.0',
  mcpServers: [
    { name: 'runner', transport: 'stdio', command: 'bin/run.js' },
    { name: 'fetcher', transport: 'http', url: 'https://mcp.example.invalid/sse' },
  ],
  skills: [{ path: 'skills/doc' }],
} as const

/** A minimal valid package (one stdio + one http server, one skill). */
function packageBytes(version = '1.2.0'): Uint8Array {
  return zipSync({
    'plugin.json': strToU8(JSON.stringify({ ...MANIFEST, version })),
    'bin/run.js': strToU8('#!/usr/bin/env node\n'),
    'skills/doc/SKILL.md': strToU8('---\nname: Doc\ndescription: Build the docs\n---\nBody.'),
  })
}

/** Deterministic content-based stand-in for the SHA-256 port (64 hex chars). */
function fakeSha256(): Sha256 {
  return async (bytes) => {
    let value = 2166136261
    for (const byte of bytes) {
      value ^= byte
      value = Math.imul(value, 16777619) >>> 0
    }
    return value.toString(16).padStart(8, '0').repeat(8)
  }
}

/** A thrown coded error: a StoreError, or the passthrough PackageError (route translates by `code`). */
interface CodedError {
  code: string
  reason?: string
  path?: string
}

async function codedErrorOf(promise: Promise<unknown>): Promise<CodedError> {
  try {
    await promise
  } catch (error) {
    expect(error instanceof StoreError || error instanceof PackageError).toBe(true)
    return error as CodedError
  }
  throw new Error('expected the promise to reject with a coded error')
}

/** In-memory installer double: the R18 comparison, dev/version conflicts, the ledger and events. */
class FakeInstaller implements InstallerLike {
  readonly installs: Array<{ bytes: Uint8Array; expect: { id: string; version: string; sha256: string } | null; source: string; enableServers: boolean }> = []
  readonly uninstalls: string[] = []
  readonly published: Array<{ kind: string; packageId: string; version: string | null }> = []
  readonly devPackageIds = new Set<string>()
  private readonly ledger: InstalledRecord[] = []
  private readonly sha256: Sha256

  constructor(sha256: Sha256) {
    this.sha256 = sha256
  }

  async install(input: Parameters<InstallerLike['install']>[0]): Promise<InstalledRecord> {
    this.installs.push(input)
    const inspection = await inspectIpk(input.bytes, { sha256: this.sha256 })
    if (input.expect !== null) {
      const same =
        inspection.manifest.id === input.expect.id &&
        inspection.manifest.version === input.expect.version &&
        inspection.sha256 === input.expect.sha256
      if (!same) throw new PackageError('PACKAGE_INTEGRITY_FAILED', 'downloaded bytes do not match the catalog entry')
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
    this.published.push({
      kind: existing !== undefined ? 'updated' : 'installed',
      packageId: record.packageId,
      version: record.version,
    })
    return record
  }

  async uninstall(packageId: string): Promise<void> {
    this.uninstalls.push(packageId)
    const index = this.ledger.findIndex((record) => record.packageId === packageId)
    if (index === -1) throw new PackageError('PACKAGE_NOT_FOUND', `package '${packageId}' is not installed`)
    this.ledger.splice(index, 1)
    this.published.push({ kind: 'uninstalled', packageId, version: null })
  }

  async installed(): Promise<InstalledRecord[]> {
    return [...this.ledger]
  }

  /** Seeds the ledger directly (the "already installed" side of E10/E11/E12). */
  seed(record: InstalledRecord): void {
    this.ledger.push(record)
  }
}

function installedRecordOf(version: string, sha: string): InstalledRecord {
  return {
    packageId: PACKAGE_ID,
    version,
    name: 'Doc Tools',
    source: 'store',
    installedAt: ISO_NOW,
    sha256: sha,
    servers: [{ id: 'doc-tools-runner', name: 'runner' }],
    skills: ['doc-tools-doc'],
  }
}

function makeEntry(sha: string, size: number, versions: string[]): StoreEntry {
  const latest = versions[0] ?? '1.2.0'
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
      version: latest,
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: sha,
      size,
      permissions: ['exec', 'network'],
      servers: 2,
      skills: 1,
    },
    versions: versions.map((version) => ({
      version,
      publishedAt: ISO_NOW,
      changelog: null,
      sha256: sha,
      size,
      yanked: false,
    })),
  }
}

interface Harness {
  store: FakeStorePort
  clock: FakeClock
  logger: FakeLogger
  http: FakeGuardedHttp
  installer: FakeInstaller
  service: PluginStoreService
  sha: (bytes: Uint8Array) => Promise<string>
  signer: TestStoreSigner
  envelope: SignedCatalog
}

async function harness(
  options: {
    versions?: string[]
    downloadBytes?: Uint8Array
    downloadStatus?: number
    downloadFails?: boolean
    localFile?: Uint8Array
  } = {},
): Promise<Harness> {
  const versions = options.versions ?? ['1.2.0']
  const clock = new FakeClock(NOW_MS)
  const logger = new FakeLogger()
  const store = new FakeStorePort()
  const sha = fakeSha256()
  const bytesByVersion = new Map(versions.map((version) => [version, packageBytes(version)]))
  const fallbackSha = await sha(bytesByVersion.get(versions[0] ?? '1.2.0') ?? new Uint8Array(0))
  const entry = makeEntry(fallbackSha, (bytesByVersion.get(versions[0] ?? '') ?? new Uint8Array(0)).byteLength, versions)
  // Per-version sha256 values: the entry lists what each download must hash to.
  for (const [version, bytes] of bytesByVersion) {
    const meta = version === entry.latest.version ? entry.latest : entry.versions.find((item) => item.version === version)
    if (meta !== undefined) {
      meta.sha256 = await sha(bytes)
      meta.size = bytes.byteLength
    }
  }
  const signer = await makeTestSigner()
  const document: CatalogDocument = { version: 1, seq: 1, generatedAt: ISO_NOW, packages: [entry] }
  const payload = JSON.stringify(document)
  const envelope: SignedCatalog = {
    payload,
    signature: { algorithm: 'Ed25519', keyId: signer.keyId, value: await signer.sign(payload) },
  }
  const env: StoreConfig = {
    url: ORIGIN,
    storeKey: JSON.stringify({ [signer.keyId]: Buffer.from(signer.publicKeyBytes).toString('base64') }),
    allowPrivate: false,
  }
  const config = createStoreConfigSource({ store, env, defaults: emptyStoreConfig(), logger })
  const http = new FakeGuardedHttp([
    {
      prefix: `${ORIGIN}${CATALOG_PATH}`,
      handle: async () => ({ status: 200, headers: { etag: '"cat-1"' }, body: new TextEncoder().encode(JSON.stringify(envelope)) }),
    },
    {
      prefix: `${ORIGIN}/api/v1/store/packages`,
      handle: async (url) => {
        if (options.downloadFails) throw new FakeTransportError('NETWORK_FAILED')
        if (options.downloadStatus !== undefined) return { status: options.downloadStatus, headers: {}, body: new Uint8Array(0) }
        if (options.downloadBytes !== undefined) {
          return { status: 200, headers: { 'x-infinia-package-sha256': await sha(options.downloadBytes) }, body: options.downloadBytes }
        }
        const version = url.split('/versions/')[1]?.replace('/download', '') ?? ''
        const bytes = bytesByVersion.get(version)
        if (bytes === undefined) return { status: 404, headers: {}, body: new Uint8Array(0) }
        return { status: 200, headers: { 'x-infinia-package-sha256': await sha(bytes) }, body: bytes }
      },
    },
  ])
  const fetcher = new CatalogFetcher({ config, store, http, verify: webCryptoEd25519Verifier(), clock, logger })
  const installer = new FakeInstaller(sha)
  const localFile = options.localFile ?? packageBytes()
  const service = new PluginStoreService({
    catalog: fetcher,
    http,
    installer,
    readLocalFile: async (path) => {
      if (path !== LOCAL_PATH) throw new Error(`ENOENT: ${path}`)
      return localFile
    },
    sha256: sha,
    clock,
    logger,
  })
  return { store, clock, logger, http, installer, service, sha, signer, envelope }
}

function expectKind<T extends { kind: 'preview' | 'installed' }>(result: T, kind: T['kind']): void {
  expect(result.kind).toBe(kind)
  if (result.kind !== kind) throw new Error(`expected ${kind}`)
}

describe('two-step install (E8/E9)', () => {
  it('E8: preview downloads once without installing; confirm installs from the cached bytes', async () => {
    const h = await harness()
    const preview = await h.service.install(PACKAGE_ID, 'latest', {})
    expectKind(preview, 'preview')
    if (preview.kind !== 'preview') return
    expect(preview.preview.entry.id).toBe(PACKAGE_ID)
    expect(preview.preview.installed).toBeNull()
    expect(preview.preview.permissions).toEqual(['exec', 'network'])
    expect(await h.installer.installed()).toEqual([]) // no ledger entry yet
    const downloads = () => h.http.calls.filter((call) => call.url.includes('/download')).length
    expect(downloads()).toBe(1)

    const done = await h.service.install(PACKAGE_ID, 'latest', { confirm: true })
    expectKind(done, 'installed')
    if (done.kind !== 'installed') return
    expect(done.record.version).toBe('1.2.0')
    expect(done.record.source).toBe('store')
    expect(await h.installer.installed()).toHaveLength(1)
    expect(downloads()).toBe(1) // confirm reused the cached bytes (R9)
    expect(h.installer.installs).toHaveLength(1)
    expect(h.installer.published).toEqual([{ kind: 'installed', packageId: PACKAGE_ID, version: '1.2.0' }])
  })

  it('E9: confirm with bytes that do not match the catalog sha fails integrity, cleanly', async () => {
    // The catalog lists the sha of the real package; the download serves other valid bytes.
    const h = await harness({ downloadBytes: packageBytes('9.9.9') })
    const error = await codedErrorOf(h.service.install(PACKAGE_ID, 'latest', { confirm: true }))
    expect(error.code).toBe('PACKAGE_INTEGRITY_FAILED')
    expect(await h.installer.installed()).toEqual([])
    expect(h.installer.published).toEqual([])
  })
})

describe('conflicts and updates (E10/E11)', () => {
  it('E10: reinstalling the installed version conflicts; a dev-registered id conflicts', async () => {
    const h = await harness()
    const bytes = packageBytes()
    h.installer.seed(installedRecordOf('1.2.0', await h.sha(bytes)))
    const versionClash = await codedErrorOf(h.service.install(PACKAGE_ID, '1.2.0', { confirm: true }))
    expect(versionClash.code).toBe('PACKAGE_VERSION_CONFLICT')
    h.installer.devPackageIds.add(PACKAGE_ID)
    const devClash = await codedErrorOf(h.service.install(PACKAGE_ID, '1.2.0', { confirm: true }))
    expect(devClash.code).toBe('PACKAGE_DEV_CONFLICT')
    expect(h.installer.published).toEqual([])
  })

  it('E11: check reports the update, install applies it, the next check is empty', async () => {
    const h = await harness({ versions: ['1.3.0', '1.2.0'] })
    h.installer.seed(installedRecordOf('1.2.0', await h.sha(packageBytes('1.2.0'))))
    const list = await h.service.installed()
    expect(list.items[0]?.version).toBe('1.2.0')
    expect(list.nextCursor).toBeNull()
    const checks = await h.service.check()
    expect(checks.items).toEqual([
      { packageId: PACKAGE_ID, name: 'Doc Tools', installedVersion: '1.2.0', latestVersion: '1.3.0' },
    ])
    const done = await h.service.install(PACKAGE_ID, 'latest', { confirm: true })
    expectKind(done, 'installed')
    if (done.kind !== 'installed') return
    expect(done.record.version).toBe('1.3.0')
    expect(h.installer.published.at(-1)).toMatchObject({ kind: 'updated', version: '1.3.0' })
    expect((await h.service.check()).items).toEqual([])
  })

  it('check skips local packages and packages that left the catalog (R11)', async () => {
    const h = await harness({ versions: ['1.3.0', '1.2.0'] })
    const local = { ...installedRecordOf('1.0.0', await h.sha(new Uint8Array(1))), packageId: 'app.infinia.local', source: 'local' as const }
    const gone = { ...installedRecordOf('1.0.0', await h.sha(new Uint8Array(2))), packageId: 'app.infinia.gone' }
    h.installer.seed(local)
    h.installer.seed(gone)
    expect((await h.service.check()).items).toEqual([])
  })

  it('an unknown package and a yanked-absent version refuse with the right codes', async () => {
    const h = await harness()
    const unknown = await codedErrorOf(h.service.install('app.infinia.nope', 'latest', {}))
    expect(unknown.code).toBe('PACKAGE_NOT_FOUND')
    const absent = await codedErrorOf(h.service.install(PACKAGE_ID, '9.0.0', {}))
    expect(absent.code).toBe('VERSION_NOT_FOUND')
  })

  it('a non-200 download answers UPSTREAM_STORE_FAILED (R10)', async () => {
    const h = await harness({ downloadStatus: 404 })
    const error = await codedErrorOf(h.service.install(PACKAGE_ID, 'latest', { confirm: true }))
    expect(error.code).toBe('UPSTREAM_STORE_FAILED')
    expect(h.installer.published).toEqual([])
  })

  it('a transport-level download rejection surfaces as UPSTREAM_STORE_FAILED with a warn', async () => {
    const h = await harness({ downloadFails: true })
    const error = await codedErrorOf(h.service.install(PACKAGE_ID, 'latest', { confirm: true }))
    expect(error.code).toBe('UPSTREAM_STORE_FAILED')
    expect(h.logger.entries.some((record) => record.level === 'warn' && record.fields.code === 'NETWORK_FAILED')).toBe(
      true,
    )
  })
})

describe('uninstall (E12)', () => {
  it('E12: uninstall drops the ledger entry; unknown ids are PACKAGE_NOT_FOUND', async () => {
    const h = await harness()
    h.installer.seed(installedRecordOf('1.2.0', await h.sha(packageBytes())))
    await h.service.uninstall(PACKAGE_ID)
    expect(h.installer.uninstalls).toEqual([PACKAGE_ID])
    expect(await h.installer.installed()).toEqual([])
    expect(h.installer.published).toEqual([{ kind: 'uninstalled', packageId: PACKAGE_ID, version: null }])
    const error = await codedErrorOf(h.service.uninstall('app.infinia.nope'))
    expect(error.code).toBe('PACKAGE_NOT_FOUND')
  })
})

describe('local packages (E13)', () => {
  it('E13: a local file previews, installs as local, and unreadable paths refuse', async () => {
    const bytes = packageBytes()
    const h = await harness({ localFile: bytes })
    const preview = await h.service.installLocal({ path: LOCAL_PATH })
    expectKind(preview, 'preview')
    if (preview.kind !== 'preview') return
    expect(preview.preview.entry).toEqual({
      id: PACKAGE_ID,
      name: 'Doc Tools',
      description: 'Documentation tools.',
      version: '1.2.0',
      permissions: ['exec', 'network'],
      servers: 2,
      skills: 1,
    })
    expect(preview.preview.sha256).toBe(await h.sha(bytes))
    expect(preview.preview.size).toBe(bytes.byteLength)
    expect(preview.preview.path).toBe(LOCAL_PATH)
    expect(await h.installer.installed()).toEqual([])

    const done = await h.service.installLocal({ path: LOCAL_PATH, confirm: true, enableServers: false })
    expectKind(done, 'installed')
    if (done.kind !== 'installed') return
    expect(done.record.source).toBe('local')
    expect(done.record.version).toBe('1.2.0')
  })

  it('E13: a missing body field, a relative path and an unreadable file refuse in order', async () => {
    const h = await harness()
    const noPath = await codedErrorOf(h.service.installLocal({} as LocalInstallBody))
    expect(noPath.code).toBe('INVALID_BODY')
    expect(noPath.path).toBe('path')
    const relative = await codedErrorOf(h.service.installLocal({ path: 'relative.ipk' }))
    expect(relative.code).toBe('INVALID_BODY')
    expect(relative.path).toBe('path')
    const missing = await codedErrorOf(h.service.installLocal({ path: '/tmp/nope.ipk' }))
    expect(missing.code).toBe('PACKAGE_NOT_FOUND')
  })

  it('a local confirm reuses the cached bytes instead of re-reading the file (R9)', async () => {
    const reads: string[] = []
    const clock = new FakeClock(NOW_MS)
    const logger = new FakeLogger()
    const sha = fakeSha256()
    const bytes = packageBytes()
    const installer = new FakeInstaller(sha)
    const config = createStoreConfigSource({
      store: new FakeStorePort(),
      env: { url: '', storeKey: '', allowPrivate: false },
      defaults: emptyStoreConfig(),
      logger,
    })
    const fetcher = new CatalogFetcher({
      config,
      store: new FakeStorePort(),
      http: new FakeGuardedHttp([]),
      verify: webCryptoEd25519Verifier(),
      clock,
      logger,
    })
    const service = new PluginStoreService({
      catalog: fetcher,
      http: new FakeGuardedHttp([]),
      installer,
      readLocalFile: async (path) => {
        reads.push(path)
        return bytes
      },
      sha256: sha,
      clock,
      logger,
    })
    await service.installLocal({ path: LOCAL_PATH })
    await service.installLocal({ path: LOCAL_PATH, confirm: true })
    expect(reads).toEqual([LOCAL_PATH])
    expect(await installer.installed()).toHaveLength(1)
  })
})
