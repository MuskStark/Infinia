import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeFsPort,
  FakeLogger,
  FakeStorePort,
  type CreateMcpServerBody,
  type Event,
  type InstalledRecord,
  type JsonValue,
} from '@infinia/v2-protocol'

import type { StoredMcpServer } from '../mcp/service.js'
import { PackageError } from './errors.js'
import { PackageInstaller } from './installer.js'
import type { InstallerMcp } from './installer.js'
import { readLedger } from './ledger.js'
import { buildIpk, e1ManifestJson, e1Package, webSha256 } from './testing.js'

/**
 * specs/packages E10–E17 and R12 (card R10.2, 〔2026-12-12 复核修订〕): the
 * atomic install / update / uninstall state machine over the `FakeFsPort`,
 * a `FakeStorePort` and an in-memory MCP fake — including the
 * record-replacing update, the byte-exact rollback and the serialized
 * concurrent installs.
 */

const DATA_DIR = '/data'
const PKG_ID = 'app.infinia.doc-tools'
const INSTALL_DIR = `packages/${PKG_ID}`
const SKILL_MD = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'
const WRITER_MJS = 'export const hello = "writer"\n'
const WRITER_ENTRY = '/data/packages/app.infinia.doc-tools/mcp/writer.mjs'

/** In-memory `InstallerMcp`: stores full records, can fail per server id. */
class FakeMcp implements InstallerMcp {
  readonly records = new Map<string, StoredMcpServer>()
  readonly failUpsert = new Set<string>()
  readonly removed: string[] = []

  async upsertWithId(serverId: string, body: CreateMcpServerBody): Promise<unknown> {
    if (this.failUpsert.has(serverId)) throw new Error('create refused')
    this.records.set(serverId, {
      id: serverId,
      name: body.name,
      transport: body.transport,
      enabled: body.enabled ?? true,
      ...(body.command !== undefined ? { command: body.command } : {}),
      ...(body.args !== undefined ? { args: [...body.args] } : {}),
      ...(body.url !== undefined ? { url: body.url } : {}),
    })
    return null
  }

  async remove(serverId: string): Promise<unknown> {
    this.records.delete(serverId)
    this.removed.push(serverId)
    return null
  }

  async storedOf(serverId: string): Promise<StoredMcpServer | null> {
    return this.records.get(serverId) ?? null
  }
}

/** A `FakeStorePort` whose ledger key can be made to fail on write. */
class LedgerFailingStore extends FakeStorePort {
  failLedger = false

  async set(key: string, value: JsonValue): Promise<void> {
    if (this.failLedger && key === 'store/ledger') throw new Error('ledger write refused')
    await super.set(key, value)
  }
}

interface Harness {
  fs: FakeFsPort
  store: FakeStorePort
  mcp: FakeMcp
  events: Event[]
  devIds: string[]
  installer: PackageInstaller
}

function makeHarness(store: FakeStorePort = new FakeStorePort()): Harness {
  const fs = new FakeFsPort()
  const mcp = new FakeMcp()
  const events: Event[] = []
  const devIds: string[] = []
  let counter = 0
  const installer = new PackageInstaller({
    fs,
    store,
    dataDir: DATA_DIR,
    mcp,
    devPackageIds: async () => devIds,
    randomId: () => (counter += 1).toString(16).padStart(8, '0'),
    sha256: webSha256,
    clock: new FakeClock(Date.UTC(2026, 11, 12)),
    logger: new FakeLogger(),
    publish: (event) => {
      events.push(event)
    },
  })
  return { fs, store, mcp, events, devIds, installer }
}

/** The doc-tools manifest at `version`, optionally mutated before stringifying. */
function docToolsManifest(version: string, mutate?: (manifest: Record<string, unknown>) => void): string {
  const manifest: Record<string, unknown> = JSON.parse(e1ManifestJson())
  manifest.version = version
  mutate?.(manifest)
  return JSON.stringify(manifest)
}

function docToolsBytes(version: string, mutate?: (manifest: Record<string, unknown>) => void): Uint8Array {
  return buildIpk({
    'plugin.json': docToolsManifest(version, mutate),
    'mcp/writer.mjs': WRITER_MJS,
    'skills/doc-writer/SKILL.md': SKILL_MD,
  })
}

/** Installs the doc-tools package at `version` with a matching `expect`. */
async function installDocTools(harness: Harness, version = '1.2.0', source: 'store' | 'local' = 'store'): Promise<InstalledRecord> {
  const bytes = docToolsBytes(version)
  return harness.installer.install({
    bytes,
    expect: { id: PKG_ID, version, sha256: await webSha256(bytes) },
    source,
    enableServers: true,
  })
}

/** Recursively reads every file of a directory as bytes. */
async function snapshotTree(fs: FakeFsPort, dir: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>()
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await fs.listDir(DATA_DIR, rel)) {
      const child = `${rel}/${entry.name}`
      if (entry.kind === 'directory') await walk(child)
      else files.set(child, (await fs.readBytes(DATA_DIR, child)).bytes)
    }
  }
  await walk(dir)
  return files
}

function treesEqual(a: Map<string, Uint8Array>, b: Map<string, Uint8Array>): boolean {
  if (a.size !== b.size) return false
  return [...a.entries()].every(([key, bytes]) => {
    const other = b.get(key)
    return other !== undefined && bytes.length === other.length && bytes.every((byte, index) => byte === other[index])
  })
}

/** The `store.changed` payloads of an event list, in order. */
function changedPayloads(events: Event[]): Array<{ kind: string; packageId: string; version: string | null }> {
  return events.flatMap((event) => (event.type === 'store.changed' ? [event.payload] : []))
}

/** The writer-only server list of an update that drops the remote server. */
function dropRemote(manifest: Record<string, unknown>): void {
  manifest.mcpServers = [{ name: 'writer', transport: 'stdio', command: 'mcp/writer.mjs', args: ['--quiet'] }]
}

describe('E10 安装成功（正例）', () => {
  it('stages the R8 layout, creates the MCP records and writes the ledger', async () => {
    const harness = makeHarness()
    const bytes = e1Package()
    const record = await harness.installer.install({
      bytes,
      expect: { id: PKG_ID, version: '1.2.0', sha256: await webSha256(bytes) },
      source: 'store',
      enableServers: true,
    })
    const files = [...(await snapshotTree(harness.fs, INSTALL_DIR)).keys()].sort()
    expect(files).toEqual([`${INSTALL_DIR}/mcp/writer.mjs`, `${INSTALL_DIR}/plugin.json`, `${INSTALL_DIR}/skills/doc-tools-doc-writer/SKILL.md`])
    expect((await harness.fs.readFile(DATA_DIR, `${INSTALL_DIR}/plugin.json`)).content).toBe(e1ManifestJson())
    expect(harness.mcp.records.get('pkg-doc-tools-writer')).toEqual({
      id: 'pkg-doc-tools-writer',
      name: 'Doc Tools · writer',
      transport: 'stdio',
      command: WRITER_ENTRY,
      args: ['--quiet'],
      enabled: true,
    })
    expect(harness.mcp.records.get('pkg-doc-tools-remote')).toEqual({
      id: 'pkg-doc-tools-remote',
      name: 'Doc Tools · remote',
      transport: 'http',
      url: 'https://api.example.com/mcp',
      enabled: true,
    })
    const ledger = await readLedger(harness.store)
    expect(ledger.packages).toHaveLength(1)
    expect(ledger.packages[0]).toMatchObject({
      packageId: PKG_ID,
      version: '1.2.0',
      name: 'Doc Tools',
      source: 'store',
      installedAt: '2026-12-12T00:00:00.000Z',
      servers: [
        { id: 'pkg-doc-tools-writer', name: 'writer' },
        { id: 'pkg-doc-tools-remote', name: 'remote' },
      ],
      skills: ['doc-tools-doc-writer'],
    })
    expect(record).toEqual(ledger.packages[0])
    const staged = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(staged).toEqual([PKG_ID])
    expect(changedPayloads(harness.events)).toEqual([{ kind: 'installed', packageId: PKG_ID, version: '1.2.0' }])
    expect(harness.events[0]?.seq).toBe(1)
  })
})

describe('E11 完整性不符（错误）', () => {
  it('refuses a wrong sha256 and a wrong version before any write', async () => {
    const harness = makeHarness()
    const bytes = e1Package()
    const sha256 = await webSha256(bytes)
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.2.0', sha256: 'b'.repeat(64) }, source: 'store', enableServers: true }),
    ).rejects.toBeInstanceOf(PackageError)
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.0.0', sha256: sha256 }, source: 'store', enableServers: true }),
    ).rejects.toMatchObject({ code: 'PACKAGE_INTEGRITY_FAILED' })
    expect(await harness.fs.stat(DATA_DIR, INSTALL_DIR)).toBeNull()
    expect((await harness.fs.listDir(DATA_DIR, 'packages')).filter((entry) => entry.name.startsWith('.staging-'))).toEqual([])
    expect(harness.mcp.records.size).toBe(0)
    expect((await readLedger(harness.store)).packages).toEqual([])
    expect(harness.events).toEqual([])
  })
})

describe('E12 更新与回滚（正例与错误）', () => {
  it('keeps the user’s enabled flags on update, and rolls a failed update back', async () => {
    const harness = makeHarness()
    await installDocTools(harness)
    const writer = harness.mcp.records.get('pkg-doc-tools-writer')
    if (writer !== undefined) writer.enabled = false // the user disables it after install
    // Successful update to 1.3.0 with the same server list; enableServers applies to nobody.
    await installDocTools(harness, '1.3.0')
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.3.0')
    expect(harness.mcp.records.get('pkg-doc-tools-writer')?.enabled).toBe(false)
    expect(harness.mcp.records.get('pkg-doc-tools-remote')?.enabled).toBe(true)
    let names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names.some((name) => name.startsWith('.old-'))).toBe(false)
    // Failed update to 1.4.0: the second MCP record create throws.
    harness.mcp.failUpsert.add('pkg-doc-tools-remote')
    const before = await snapshotTree(harness.fs, INSTALL_DIR)
    const recordsBefore = [...harness.mcp.records.entries()]
    await expect(installDocTools(harness, '1.4.0')).rejects.toThrow('create refused')
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.3.0')
    expect(treesEqual(before, await snapshotTree(harness.fs, INSTALL_DIR))).toBe(true)
    expect([...harness.mcp.records.entries()]).toEqual(recordsBefore)
    names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names.every((name) => !name.startsWith('.'))).toBe(true)
    expect(changedPayloads(harness.events)).toEqual([
      { kind: 'installed', packageId: PKG_ID, version: '1.2.0' },
      { kind: 'updated', packageId: PKG_ID, version: '1.3.0' },
      { kind: 'updated', packageId: PKG_ID, version: '1.3.0' },
    ])
  })
})

describe('E13 同版本重装（错误）', () => {
  it('refuses the same version and leaves the disk untouched', async () => {
    const harness = makeHarness()
    await installDocTools(harness)
    const before = await snapshotTree(harness.fs, INSTALL_DIR)
    const recordsBefore = [...harness.mcp.records.entries()]
    await expect(installDocTools(harness, '1.2.0')).rejects.toMatchObject({ code: 'PACKAGE_VERSION_CONFLICT' })
    expect(treesEqual(before, await snapshotTree(harness.fs, INSTALL_DIR))).toBe(true)
    expect([...harness.mcp.records.entries()]).toEqual(recordsBefore)
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.2.0')
    expect(changedPayloads(harness.events)).toEqual([{ kind: 'installed', packageId: PKG_ID, version: '1.2.0' }])
  })
})

describe('E14 卸载（正例）', () => {
  it('removes exactly the package’s records and directory, then refuses unknown ids', async () => {
    const harness = makeHarness()
    await installDocTools(harness)
    harness.mcp.records.set('m-1', { id: 'm-1', name: 'Mine', transport: 'stdio', command: '/bin/true', enabled: true })
    harness.mcp.records.delete('pkg-doc-tools-remote') // already gone: skipped
    await harness.installer.uninstall(PKG_ID)
    expect(harness.mcp.records.has('pkg-doc-tools-writer')).toBe(false)
    expect(harness.mcp.records.has('pkg-doc-tools-remote')).toBe(false)
    expect(harness.mcp.records.has('m-1')).toBe(true)
    expect(harness.mcp.removed).toEqual(['pkg-doc-tools-writer'])
    expect(await harness.fs.stat(DATA_DIR, INSTALL_DIR)).toBeNull()
    expect((await readLedger(harness.store)).packages).toEqual([])
    expect(changedPayloads(harness.events)).toEqual([
      { kind: 'installed', packageId: PKG_ID, version: '1.2.0' },
      { kind: 'uninstalled', packageId: PKG_ID, version: null },
    ])
    await expect(harness.installer.uninstall(PKG_ID)).rejects.toMatchObject({ code: 'PACKAGE_NOT_FOUND' })
  })
})

describe('E15 与开发登记互斥（错误）', () => {
  it('refuses a package id registered for development before any write', async () => {
    const harness = makeHarness()
    harness.devIds.push(PKG_ID)
    const bytes = e1Package()
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.2.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toMatchObject({ code: 'PACKAGE_DEV_CONFLICT' })
    expect(await harness.fs.stat(DATA_DIR, 'packages')).toBeNull()
    expect(harness.mcp.records.size).toBe(0)
    expect((await readLedger(harness.store)).packages).toEqual([])
  })
})

describe('E17 本地包（正例）', () => {
  it('installs without an expectation and records source local', async () => {
    const harness = makeHarness()
    const bytes = e1Package()
    const record = await harness.installer.install({ bytes, expect: null, source: 'local', enableServers: true })
    expect(record.source).toBe('local')
    expect((await readLedger(harness.store)).packages[0]?.source).toBe('local')
    expect(changedPayloads(harness.events)).toEqual([{ kind: 'installed', packageId: PKG_ID, version: '1.2.0' }])
  })
})

describe('R12 回滚还原（复核修订）', () => {
  it('复核① a failed update restores the replaced record exactly (args and enabled)', async () => {
    const store = new LedgerFailingStore()
    const harness = makeHarness(store)
    await installDocTools(harness)
    const writer = harness.mcp.records.get('pkg-doc-tools-writer')
    if (writer !== undefined) writer.enabled = false // the user's pre-update value
    // 1.3.0 changes the writer args; the ledger write then fails.
    const bytes = docToolsBytes('1.3.0', (manifest) => {
      const servers = manifest.mcpServers as Array<Record<string, unknown>>
      const entry = servers[0]
      if (entry !== undefined) entry['args'] = ['--verbose']
    })
    store.failLedger = true
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toThrow('ledger write refused')
    // The record is back at the old args AND the user's old enabled flag.
    expect(harness.mcp.records.get('pkg-doc-tools-writer')).toEqual({
      id: 'pkg-doc-tools-writer',
      name: 'Doc Tools · writer',
      transport: 'stdio',
      command: WRITER_ENTRY,
      args: ['--quiet'],
      enabled: false,
    })
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.2.0')
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names.every((name) => !name.startsWith('.'))).toBe(true)
    expect(changedPayloads(harness.events).at(-1)).toEqual({ kind: 'updated', packageId: PKG_ID, version: '1.2.0' })
  })

  it('复核② an update that drops a server removes it; a failed one brings it back', async () => {
    const success = makeHarness()
    await installDocTools(success)
    const bytes = docToolsBytes('1.3.0', dropRemote)
    await success.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true })
    expect(success.mcp.records.has('pkg-doc-tools-remote')).toBe(false)
    expect(success.mcp.removed).toContain('pkg-doc-tools-remote')
    expect((await readLedger(success.store)).packages[0]?.servers).toEqual([{ id: 'pkg-doc-tools-writer', name: 'writer' }])
    // The same update failing at the ledger restores the dropped record.
    const store = new LedgerFailingStore()
    const failed = makeHarness(store)
    await installDocTools(failed)
    const before = failed.mcp.records.get('pkg-doc-tools-remote')
    store.failLedger = true
    await expect(
      failed.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toThrow('ledger write refused')
    expect(failed.mcp.records.get('pkg-doc-tools-remote')).toEqual(before)
    expect((await readLedger(failed.store)).packages[0]?.version).toBe('1.2.0')
    expect((await readLedger(failed.store)).packages[0]?.servers).toHaveLength(2)
  })

  it('复核③ concurrent installs of one package serialize: one wins, one conflicts', async () => {
    const harness = makeHarness()
    const bytes = e1Package()
    const input = { bytes, expect: { id: PKG_ID, version: '1.2.0', sha256: await webSha256(bytes) }, source: 'store' as const, enableServers: true }
    const results = await Promise.allSettled([harness.installer.install(input), harness.installer.install(input)])
    const values = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
    const reasons = results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
    expect(values).toHaveLength(1)
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toMatchObject({ code: 'PACKAGE_VERSION_CONFLICT' })
    expect((await readLedger(harness.store)).packages).toHaveLength(1)
    expect(harness.mcp.records.size).toBe(2)
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names.every((name) => !name.startsWith('.staging-') && !name.startsWith('.old-'))).toBe(true)
    expect(changedPayloads(harness.events)).toEqual([{ kind: 'installed', packageId: PKG_ID, version: '1.2.0' }])
  })
})

describe('R12 启动清理与账本读取', () => {
  it('cleanupLeftovers removes .staging-* and .old-* and keeps real packages', async () => {
    const harness = makeHarness()
    await installDocTools(harness)
    harness.fs.seedFile(DATA_DIR, 'packages/.staging-abc/plugin.json', '{}')
    harness.fs.seedFile(DATA_DIR, 'packages/.old-def/plugin.json', '{}')
    await harness.installer.cleanupLeftovers()
    expect((await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)).toEqual([PKG_ID])
    await harness.installer.cleanupLeftovers() // idempotent without the packages dir contents
  })

  it('installed() mirrors the ledger', async () => {
    const harness = makeHarness()
    expect(await harness.installer.installed()).toEqual([])
    await installDocTools(harness)
    expect(await harness.installer.installed()).toEqual((await readLedger(harness.store)).packages)
  })
})

describe('R21 账本里的授权凭据（〔2026-12-13 补 · 付费预留〕）', () => {
  it('a paid store install records the entitlement triple; free and local installs carry none', async () => {
    const h = makeHarness()
    const evidence = { accountId: 'acc_000000000001', packageId: PKG_ID, expiresAt: null }
    const bytes = docToolsBytes('1.2.0')
    const paid = await h.installer.install({
      bytes,
      expect: { id: PKG_ID, version: '1.2.0', sha256: await webSha256(bytes) },
      source: 'store',
      enableServers: true,
      entitlement: evidence,
    })
    expect(paid.entitlement).toEqual(evidence)
    expect((await readLedger(h.store)).packages[0]?.entitlement).toEqual(evidence)

    // The same package at a newer version, granted until a date: the expiry
    // travels verbatim; the old record (without evidence) is replaced.
    const next = docToolsBytes('1.3.0')
    const updated = await h.installer.install({
      bytes: next,
      expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(next) },
      source: 'store',
      enableServers: true,
      entitlement: { accountId: 'acc_000000000001', packageId: PKG_ID, expiresAt: '2027-06-01T00:00:00.000Z' },
    })
    expect(updated.entitlement).toEqual({ accountId: 'acc_000000000001', packageId: PKG_ID, expiresAt: '2027-06-01T00:00:00.000Z' })

    await h.installer.uninstall(PKG_ID)
    const free = await h.installer.install({ bytes, expect: null, source: 'local', enableServers: true })
    expect(free.entitlement).toBeUndefined()
    expect((await readLedger(h.store)).packages[0]?.entitlement).toBeUndefined()
  })
})
