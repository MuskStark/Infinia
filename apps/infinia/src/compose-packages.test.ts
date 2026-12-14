import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { McpServerService, StoredMcpServerSchema, ToolRegistry, buildIpk, e1Package } from '@infinia/v2-agent'
import type { InstallerMcp, McpConnectionConfig, McpRuntimePort, McpToolListing } from '@infinia/v2-agent'
import { FakeClock, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { CreateMcpServerBody, McpReadResourceResult, McpStatus, McpToolResult, TestResult } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'
import { afterAll, describe, expect, it } from 'vitest'

import { compose } from './compose.js'
import { composePackages } from './compose/packages.js'

/**
 * Package wiring (card R10.19, specs/packages S-13): the composed installer
 * runs its R12 startup cleanup, the installed-package skill roots come out
 * in ledger order (packageId ascending, R16), the MCP records land in the
 * service the composition root handed over and the dev registry feeds the
 * R16 mutual exclusion. The E16 launch configuration runs against a REAL
 * `McpServerService` with a recording runtime, plus one end-to-end pass
 * through the real composition root.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-packages-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** A skills-only package whose id sorts before the E1 fixture's. */
function aaaPackageBytes(): Uint8Array {
  const manifest = JSON.stringify({
    kind: 'infinia-plugin',
    specVersion: 1,
    id: 'app.infinia.aaa-tools',
    name: 'AAA Tools',
    description: 'Sorts first.',
    version: '1.0.0',
    skills: [{ path: 'skills/quickstart' }],
  })
  return buildIpk({
    'plugin.json': manifest,
    'skills/quickstart/SKILL.md': '---\nname: Quickstart\ndescription: Gets you started.\n---\nBody.\n',
  })
}

/** An in-memory `InstallerMcp` recording what the installer registered. */
function fakeMcpSeam(): InstallerMcp & { ids(): string[] } {
  const records = new Map<string, CreateMcpServerBody>()
  return {
    async upsertWithId(id, body) {
      records.set(id, body)
      return {}
    },
    async remove(id) {
      return records.delete(id)
    },
    async storedOf(id) {
      const body = records.get(id)
      if (body === undefined) return null
      return StoredMcpServerSchema.parse({
        id,
        name: body.name,
        transport: body.transport,
        enabled: body.enabled,
        ...(body.command !== undefined ? { command: body.command } : {}),
        ...(body.args !== undefined ? { args: body.args } : {}),
        ...(body.url !== undefined ? { url: body.url } : {}),
      })
    },
    ids: () => [...records.keys()],
  }
}

describe('composePackages — startup cleanup and skill roots (R12/R16)', () => {
  it('returns empty skill roots and an empty ledger on a fresh data directory', async () => {
    const dataDir = freshDir('fresh')
    const wired = composePackages({ store: new FakeStorePort(), clock: new FakeClock(0), logger: new FakeLogger(), dataDir, mcp: fakeMcpSeam(), bus: new InMemoryEventBus() })
    await wired.cleanup
    await expect(wired.skillRoots()).resolves.toEqual([])
    await expect(wired.installer.installed()).resolves.toEqual([])
  })

  it('drops leftover .staging-* and .old-* directories and keeps real ones (R12)', async () => {
    const dataDir = freshDir('leftovers')
    mkdirSync(join(dataDir, 'packages', '.staging-deadbeef'), { recursive: true })
    mkdirSync(join(dataDir, 'packages', '.old-cafe'), { recursive: true })
    mkdirSync(join(dataDir, 'packages', 'app.infinia.doc-tools'), { recursive: true })
    const wired = composePackages({ store: new FakeStorePort(), clock: new FakeClock(0), logger: new FakeLogger(), dataDir, mcp: fakeMcpSeam(), bus: new InMemoryEventBus() })
    await wired.cleanup
    expect(existsSync(join(dataDir, 'packages', '.staging-deadbeef'))).toBe(false)
    expect(existsSync(join(dataDir, 'packages', '.old-cafe'))).toBe(false)
    expect(existsSync(join(dataDir, 'packages', 'app.infinia.doc-tools'))).toBe(true)
  })

  it('lists the installed package skill roots by packageId ascending regardless of install order (R16)', async () => {
    const dataDir = freshDir('roots')
    const wired = composePackages({ store: new FakeStorePort(), clock: new FakeClock(0), logger: new FakeLogger(), dataDir, mcp: fakeMcpSeam(), bus: new InMemoryEventBus() })
    await wired.installer.install({ bytes: e1Package(), expect: null, source: 'local', enableServers: false })
    await expect(wired.skillRoots()).resolves.toEqual([join(dataDir, 'packages', 'app.infinia.doc-tools')])
    await wired.installer.install({ bytes: aaaPackageBytes(), expect: null, source: 'local', enableServers: false })
    // The ledger sorts by packageId: the alphabetically-first package leads
    // even though it was installed second.
    await expect(wired.skillRoots()).resolves.toEqual([
      join(dataDir, 'packages', 'app.infinia.aaa-tools'),
      join(dataDir, 'packages', 'app.infinia.doc-tools'),
    ])
  })

  it('refuses a package whose id is registered in the dev registry (R16, the composition reader)', async () => {
    const dataDir = freshDir('devconflict')
    mkdirSync(join(dataDir, 'packages'), { recursive: true })
    writeFileSync(
      join(dataDir, 'packages', 'dev.json'),
      `${JSON.stringify({ version: 1, devPlugins: [{ id: 'app.infinia.doc-tools', path: '/tmp/somewhere' }] })}\n`,
    )
    const wired = composePackages({ store: new FakeStorePort(), clock: new FakeClock(0), logger: new FakeLogger(), dataDir, mcp: fakeMcpSeam(), bus: new InMemoryEventBus() })
    await expect(wired.installer.install({ bytes: e1Package(), expect: null, source: 'local', enableServers: false })).rejects.toMatchObject({
      code: 'PACKAGE_DEV_CONFLICT',
    })
  })
})

describe('composePackages — the MCP records ride the handed-over service (R9/R10)', () => {
  it('registers the package servers with the E16 node launch configuration', async () => {
    const runtime = new RecordingRuntime()
    const mcp = new McpServerService({
      store: new FakeStorePort(),
      clock: new FakeClock(0),
      registry: new ToolRegistry(),
      runtime,
      nodeExecutable: () => process.execPath,
    })
    const dataDir = freshDir('launch')
    const wired = composePackages({ store: new FakeStorePort(), clock: new FakeClock(0), logger: new FakeLogger(), dataDir, mcp, bus: new InMemoryEventBus() })
    const record = await wired.installer.install({ bytes: e1Package(), expect: null, source: 'local', enableServers: true })
    const writer = runtime.applied.find((call) => call.serverId === 'pkg-doc-tools-writer')
    expect(writer).toEqual({
      serverId: 'pkg-doc-tools-writer',
      config: {
        transport: 'stdio',
        command: process.execPath,
        args: [join(dataDir, 'packages', 'app.infinia.doc-tools', 'mcp', 'writer.mjs'), '--quiet'],
      },
      enabled: true,
    })
    const remote = runtime.applied.find((call) => call.serverId === 'pkg-doc-tools-remote')
    expect(remote).toMatchObject({ serverId: 'pkg-doc-tools-remote', config: { transport: 'http', url: 'https://api.example.com/mcp' }, enabled: true })
    expect(record.servers).toEqual([
      { id: 'pkg-doc-tools-writer', name: 'writer' },
      { id: 'pkg-doc-tools-remote', name: 'remote' },
    ])
    expect(record.skills).toEqual(['doc-tools-doc-writer'])
  })
})

describe('compose — the installer rides the real composition root', () => {
  it('installs into the composed MCP directory and exposes ledger and skill roots', async () => {
    const composed = compose({ env: { INFINIA_TOKEN: 't0k3n' }, dataDir: join(root, `app-${Math.random().toString(36).slice(2, 8)}`) })
    try {
      await composed.packagesCleanup
      await expect(composed.packageSkillRoots()).resolves.toEqual([])
      await composed.installer.install({ bytes: e1Package(), expect: null, source: 'local', enableServers: false })
      const listed = (await composed.mcp.list())
        .items.filter((server) => server.id.startsWith('pkg-'))
        .sort((a, b) => (a.id < b.id ? -1 : 1))
      expect(listed.map((server) => [server.id, server.name, server.enabled])).toEqual([
        ['pkg-doc-tools-remote', 'Doc Tools · remote', false],
        ['pkg-doc-tools-writer', 'Doc Tools · writer', false],
      ])
      const ledger = await composed.installer.installed()
      expect(ledger).toHaveLength(1)
      expect(ledger[0]).toMatchObject({ packageId: 'app.infinia.doc-tools', version: '1.2.0', source: 'local' })
      await expect(composed.packageSkillRoots()).resolves.toEqual([join(composed.dataDir, 'packages', 'app.infinia.doc-tools')])
      await composed.installer.uninstall('app.infinia.doc-tools')
      await expect(composed.packageSkillRoots()).resolves.toEqual([])
      expect((await composed.mcp.list()).items.some((server) => server.id.startsWith('pkg-'))).toBe(false)
    } finally {
      composed.close()
    }
  }, 30_000)
})

// --- fixtures ---------------------------------------------------------------

function freshDir(label: string): string {
  const dir = join(root, `${label}-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Recording `McpRuntimePort`: only `apply` is observed, nothing connects. */
class RecordingRuntime implements McpRuntimePort {
  readonly applied: Array<{ serverId: string; config: McpConnectionConfig; enabled: boolean }> = []

  async apply(serverId: string, config: McpConnectionConfig, enabled: boolean): Promise<void> {
    this.applied.push({ serverId, config, enabled })
  }

  async forget(): Promise<void> {}
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async listTools(): Promise<McpToolListing[]> {
    return []
  }

  async callTool(): Promise<McpToolResult> {
    return { ok: false, error: { code: 'MCP_NOT_CONNECTED', message: 'recording runtime' } }
  }

  async readResource(): Promise<McpReadResourceResult> {
    return { ok: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'recording runtime' } }
  }

  async status(): Promise<McpStatus> {
    return { state: 'disconnected' }
  }

  async probe(): Promise<TestResult> {
    return { ok: false, error: { code: 'NETWORK_FAILED', message: 'recording runtime' } }
  }

  onConnectionState(): void {}
  onToolsChanged(): void {}
}
