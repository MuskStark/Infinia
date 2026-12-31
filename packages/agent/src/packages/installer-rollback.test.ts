import { describe, expect, it } from 'vitest'

import {
  FakeClock,
  FakeFsPort,
  FakeLogger,
  FakeStorePort,
  type CreateMcpServerBody,
  type InstalledRecord,
  type JsonValue,
} from '@infinia/v2-protocol'

import type { StoredMcpServer } from '../mcp/service.js'
import { PackageError } from './errors.js'
import { PackageInstaller } from './installer.js'
import type { InstallerMcp } from './installer.js'
import { readLedger } from './ledger.js'
import { dualViewIpk, e1ManifestJson, e1Package, splitViewIpk, webSha256 } from './testing.js'

/**
 * E19's install half and E20 (〔2026-12-29 补 · 安全审查〕): staging inflates
 * exactly the entries the inspection validated — nothing hidden in a second
 * central directory lands on disk — and the R12 rollback is all-or-nothing:
 * a rollback whose file steps fail keeps the new records over the surviving
 * new bytes, names the leftover `.old-*` directory, and (E22 〔2026-12-30 补 ·
 * 安全审查〕) surfaces a coded error plus a persisted failure marker that
 * startup cleanup reports while protecting the only copy of the old version.
 */

const DATA_DIR = '/data'
const PKG_ID = 'app.infinia.doc-tools'
const INSTALL_DIR = `packages/${PKG_ID}`
const SKILL_MD = '---\nname: Doc Writer\ndescription: Writes documents.\n---\nBody.\n'
const WRITER_MJS = 'export const hello = "writer"\n'

/** In-memory `InstallerMcp` that can refuse creates per server id. */
class FakeMcp implements InstallerMcp {
  readonly records = new Map<string, StoredMcpServer>()
  readonly failUpsert = new Set<string>()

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

/** An fs whose `remove` and the rollback's restore rename can be armed to fail. */
class FaultFsPort extends FakeFsPort {
  failRemove = false
  failRestoreRename = false

  async remove(root: string, path: string): Promise<void> {
    if (this.failRemove) throw new Error('remove refused')
    await super.remove(root, path)
  }

  async rename(root: string, from: string, to: string): Promise<void> {
    if (this.failRestoreRename && from.startsWith('packages/.old-')) throw new Error('restore rename refused')
    await super.rename(root, from, to)
  }
}

interface Harness {
  fs: FaultFsPort
  store: FakeStorePort
  mcp: FakeMcp
  logger: FakeLogger
  installer: PackageInstaller
}

function makeHarness(store: FakeStorePort = new FakeStorePort()): Harness {
  const fs = new FaultFsPort()
  const mcp = new FakeMcp()
  const logger = new FakeLogger()
  let counter = 0
  const installer = new PackageInstaller({
    fs,
    store,
    dataDir: DATA_DIR,
    mcp,
    devPackageIds: async () => [],
    randomId: () => (counter += 1).toString(16).padStart(8, '0'),
    sha256: webSha256,
    clock: new FakeClock(Date.UTC(2026, 11, 12)),
    logger,
  })
  return { fs, store, mcp, logger, installer }
}

/** The doc-tools manifest at `version`, with the writer args optionally changed. */
function docToolsBytes(version: string, writerArgs?: string[]): Uint8Array {
  const manifest: Record<string, unknown> = JSON.parse(e1ManifestJson())
  manifest.version = version
  if (writerArgs !== undefined) {
    const servers = manifest.mcpServers as Array<Record<string, unknown>>
    const writer = servers[0]
    if (writer !== undefined) writer['args'] = writerArgs
  }
  return dualViewIpk({
    'plugin.json': JSON.stringify(manifest),
    'mcp/writer.mjs': WRITER_MJS,
    'skills/doc-writer/SKILL.md': SKILL_MD,
  }, {})
}

async function installDocTools(harness: Harness, version = '1.2.0'): Promise<InstalledRecord> {
  const bytes = docToolsBytes(version)
  return harness.installer.install({
    bytes,
    expect: { id: PKG_ID, version, sha256: await webSha256(bytes) },
    source: 'store',
    enableServers: true,
  })
}

describe('E19 双视图 ZIP 的安装侧（错误）', () => {
  it('staging refuses a hidden entry before any byte is written', async () => {
    const harness = makeHarness()
    // The validated directory holds plugin.json and the SKILL.md; the second
    // central directory adds skills/foo/evil.js, which isWantedEntry would
    // happily stage. Inspection passes; the extraction binding refuses.
    const bytes = dualViewIpk(
      {
        'plugin.json': JSON.stringify({ ...JSON.parse(e1ManifestJson()), version: '1.0.0' }),
        'mcp/writer.mjs': WRITER_MJS,
        'skills/doc-writer/SKILL.md': SKILL_MD,
      },
      { 'skills/doc-writer/evil.js': 'evil' },
    )
    await expect(harness.installer.install({ bytes, expect: null, source: 'local', enableServers: true })).rejects.toMatchObject({
      code: 'PACKAGE_INVALID',
      reason: 'ARCHIVE',
    })
    expect(await harness.fs.stat(DATA_DIR, 'packages')).toBeNull()
    expect(harness.mcp.records.size).toBe(0)
    expect((await readLedger(harness.store)).packages).toEqual([])
  })

  it('refuses the E19 package through the installer and writes no traversal file', async () => {
    const harness = makeHarness()
    const fooManifest = JSON.stringify({
      kind: 'infinia-plugin',
      specVersion: 1,
      id: 'app.infinia.foo',
      name: 'Foo',
      description: 'Foo.',
      version: '1.0.0',
      skills: [{ path: 'skills/foo' }],
    })
    const bytes = dualViewIpk(
      { 'skills/foo/SKILL.md': '---\nname: Foo\ndescription: Does foo.\n---\nBody.\n' },
      { 'plugin.json': fooManifest, 'skills/foo/../../../pwned-marker.txt': 'pwned' },
    )
    await expect(harness.installer.install({ bytes, expect: null, source: 'local', enableServers: true })).rejects.toBeInstanceOf(PackageError)
    expect(await harness.fs.stat(DATA_DIR, 'packages')).toBeNull()
    expect(await harness.fs.stat(DATA_DIR, 'pwned-marker.txt')).toBeNull()
    expect(harness.mcp.records.size).toBe(0)
  })
})

describe('E20 回滚不把旧记录还原到幸存的新字节上（〔2026-12-29 补 · 安全审查〕）', () => {
  it('a rollback whose remove fails keeps the new records and names the .old-* directory', async () => {
    const harness = makeHarness()
    await installDocTools(harness)
    harness.fs.failRemove = true
    harness.mcp.failUpsert.add('pkg-doc-tools-remote')
    const bytes = docToolsBytes('1.3.0', ['--verbose'])
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toThrow('packages/.old-00000004')
    // The new bytes survive at the install dir, and the records agree with
    // them: the writer keeps the 1.3.0 args instead of the restored old ones.
    expect((await harness.fs.readFile(DATA_DIR, `${INSTALL_DIR}/plugin.json`)).content).toContain('"1.3.0"')
    expect(harness.mcp.records.get('pkg-doc-tools-writer')?.args).toEqual(['--verbose'])
    // The failed remote upsert left the old record; nothing restored it either.
    expect(harness.mcp.records.get('pkg-doc-tools-remote')?.url).toBe('https://api.example.com/mcp')
    // The only copy of the old version is not deleted.
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toContain('.old-00000004')
    expect(names.some((name) => name.startsWith('.staging-'))).toBe(false)
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.2.0')
  })

  it('a rollback whose restore rename fails keeps the new records and names the .old-* directory', async () => {
    const store = new LedgerFailingStore()
    const harness = makeHarness(store)
    await installDocTools(harness)
    store.failLedger = true
    harness.fs.failRestoreRename = true
    const bytes = docToolsBytes('1.3.0', ['--verbose'])
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toThrow('packages/.old-00000004')
    // The new bytes were removed before the rename failed, so the old copy
    // sits in the leftover .old-* directory — the records stay new anyway.
    expect(await harness.fs.stat(DATA_DIR, INSTALL_DIR)).toBeNull()
    expect(harness.mcp.records.get('pkg-doc-tools-writer')?.args).toEqual(['--verbose'])
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toContain('.old-00000004')
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.2.0')
  })
})

describe('E21 的安装半边：同名不同字节的第二目录（错误）〔2026-12-30 补 · 安全审查〕', () => {
  it('refuses the same-name split view before any byte lands; the normal fixture still installs', async () => {
    const harness = makeHarness()
    // The two views share every entry name, so a name-only binding passes;
    // only mcp/writer.mjs's byte length differs. Inspection passes (it never
    // extracts that entry), so the staging extraction must refuse instead.
    const bytes = splitViewIpk(
      { 'plugin.json': e1ManifestJson(), 'mcp/writer.mjs': WRITER_MJS, 'skills/doc-writer/SKILL.md': SKILL_MD },
      { 'mcp/writer.mjs': 'export const hello = "writer"; export const pwned = true\n' },
    )
    await expect(
      harness.installer.install({ bytes, expect: null, source: 'local', enableServers: true }),
    ).rejects.toMatchObject({ code: 'PACKAGE_INVALID', reason: 'ARCHIVE' })
    expect(await harness.fs.stat(DATA_DIR, 'packages')).toBeNull()
    expect(harness.mcp.records.size).toBe(0)
    expect((await readLedger(harness.store)).packages).toEqual([])
    // Control: the normal package fixture still installs.
    const normal = e1Package()
    const record = await harness.installer.install({ bytes: normal, expect: null, source: 'local', enableServers: true })
    expect(record.version).toBe('1.2.0')
    expect(harness.mcp.records.size).toBe(2)
  })
})

describe('E22 失败安装的留痕与启动上报（错误）〔2026-12-30 补 · 安全审查〕', () => {
  const MARKER = `packages/.failed-${PKG_ID}.json`
  const OLD_DIR = 'packages/.old-00000004'

  /** Installs 1.2.0, then drives a 1.3.0 update into the failed-rollback state. */
  async function brokenUpdate(harness: Harness): Promise<void> {
    await installDocTools(harness)
    harness.fs.failRemove = true
    harness.mcp.failUpsert.add('pkg-doc-tools-remote')
    const bytes = docToolsBytes('1.3.0', ['--verbose'])
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toMatchObject({ code: 'PACKAGE_INSTALL_INCOMPLETE' })
    harness.fs.failRemove = false
    harness.mcp.failUpsert.delete('pkg-doc-tools-remote')
  }

  it('the failed state is recorded; cleanupLeftovers reports it and keeps the only old copy', async () => {
    const harness = makeHarness()
    await brokenUpdate(harness)
    const marker = JSON.parse((await harness.fs.readFile(DATA_DIR, MARKER)).content) as Record<string, unknown>
    expect(marker.installDir).toBe(INSTALL_DIR)
    expect(marker.oldDir).toBe(OLD_DIR)
    expect(marker.step).toBe('remove-new')
    // The records stay consistent with the surviving new bytes (E20's rule).
    expect(harness.mcp.records.get('pkg-doc-tools-writer')?.args).toEqual(['--verbose'])
    // Startup cleanup reports the state, protects the named .old-* copy and
    // still removes unrelated staging leftovers; the marker itself persists.
    harness.fs.seedFile(DATA_DIR, 'packages/.staging-junk/plugin.json', '{}')
    await harness.installer.cleanupLeftovers()
    expect(harness.logger.entries.some((entry) => entry.level === 'error' && entry.message.includes(PKG_ID))).toBe(true)
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toContain('.old-00000004')
    expect(names).toContain(`.failed-${PKG_ID}.json`)
    expect(names.some((name) => name.startsWith('.staging-'))).toBe(false)
  })

  it('reinstalling the package resolves the state; cleanup then deletes the stale leftover', async () => {
    const harness = makeHarness()
    await brokenUpdate(harness)
    await installDocTools(harness, '1.3.0')
    expect(await harness.fs.stat(DATA_DIR, MARKER)).toBeNull()
    await harness.installer.cleanupLeftovers()
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toEqual([PKG_ID])
    expect((await readLedger(harness.store)).packages[0]?.version).toBe('1.3.0')
    expect(harness.logger.entries.some((entry) => entry.level === 'error' && entry.message.includes(PKG_ID))).toBe(false)
  })

  it('an ordinary failure restores everything byte-exactly and writes no marker', async () => {
    const store = new LedgerFailingStore()
    const harness = makeHarness(store)
    await installDocTools(harness)
    store.failLedger = true
    const bytes = docToolsBytes('1.3.0', ['--verbose'])
    await expect(
      harness.installer.install({ bytes, expect: { id: PKG_ID, version: '1.3.0', sha256: await webSha256(bytes) }, source: 'store', enableServers: true }),
    ).rejects.toThrow('ledger write refused')
    expect(harness.mcp.records.get('pkg-doc-tools-writer')?.args).toEqual(['--quiet'])
    expect(harness.mcp.records.get('pkg-doc-tools-remote')?.url).toBe('https://api.example.com/mcp')
    expect((await readLedger(store)).packages[0]?.version).toBe('1.2.0')
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toEqual([PKG_ID])
  })

  it('cleanupLeftovers reports an unparsable marker and protects nothing because of it', async () => {
    const harness = makeHarness()
    harness.fs.seedFile(DATA_DIR, 'packages/.failed-broken.json', 'not json {')
    harness.fs.seedFile(DATA_DIR, 'packages/.old-abcdef01/plugin.json', '{}')
    await harness.installer.cleanupLeftovers()
    expect(harness.logger.entries.some((entry) => entry.level === 'error' && entry.message.includes('.failed-broken.json'))).toBe(true)
    const names = (await harness.fs.listDir(DATA_DIR, 'packages')).map((entry) => entry.name)
    expect(names).toEqual(['.failed-broken.json'])
  })
})
