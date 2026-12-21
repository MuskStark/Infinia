import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { ToolRegistry } from '@infinia/v2-agent'
import { FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import { InMemoryEventBus } from '@infinia/v2-server'

import { compose } from './compose.js'
import { wireMcp } from './compose/mcp.js'
import type { McpWiring } from './compose/mcp.js'
import { createSystemClock } from './ports/clock.js'

/**
 * The built-in `qrsync` server through the REAL composition function
 * (specs/qrsync S-27, 接口/可见性 R8): the composed host lists `qrsync` as a
 * connected builtin, projects exactly the three model-visible tools under
 * `mcp__qrsync__*` with their R9 effects, and serves `ui://qrsync/app` as an
 * HTML App resource (the bundle need not be built — the placeholder degrades
 * in). The wire tools (`frames`/`end`/`save_*`) stay out of the registry.
 */

const root = mkdtempSync(join(tmpdir(), 'infinia-mcp-qrsync-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

async function waitFor(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** The real `wireMcp` over a real registry, mirroring compose-mcp-apps.test.ts. */
async function wireMcpAgainst(): Promise<McpWiring & { registry: ToolRegistry }> {
  const registry = new ToolRegistry()
  const wiring = wireMcp({
    store: new FakeStorePort(),
    clock: createSystemClock(),
    registry,
    version: '0.0.0-test',
    logger: new FakeLogger(),
    resolveChat: async () => ({ error: 'UNPROCESSABLE_NO_MODEL', message: 'no model' }),
    bus: new InMemoryEventBus(),
    publishFrame: async () => {},
    resolveWorkspaceRoot: async () => '',
  })
  return { ...wiring, registry }
}

describe('composed qrsync builtin (specs/qrsync S-27, R8/R9)', () => {
  it('lists qrsync as a connected builtin with exactly the three model-visible tools', async () => {
    const base = join(root, `run-${Math.random().toString(36).slice(2, 8)}`)
    const composed = compose({ dataDir: join(base, 'data'), env: { INFINIA_TOKEN: 't' } })
    try {
      const { registry, mcp } = await wireMcpAgainst()
      await mcp.restore()
      await waitFor(() => registry.get('mcp__qrsync__prepare') !== undefined, 'the qrsync projection')

      // The directory row: a builtin, always connected.
      const qrsync = (await mcp.list()).items.find((server) => server.id === 'qrsync')
      expect(qrsync).toMatchObject({ id: 'qrsync', transport: 'builtin', status: 'connected', name: 'Offline Transfer' })

      // R8: exactly prepare / history_list / history_delete are model-visible.
      const capabilities = new Map(registry.snapshot().map((entry) => [entry.name, entry.capability]))
      expect([...capabilities.keys()].filter((name) => name.startsWith('mcp__qrsync__')).sort()).toEqual([
        'mcp__qrsync__history_delete',
        'mcp__qrsync__history_list',
        'mcp__qrsync__prepare',
      ])
      // R9: read effects for prepare and history_list; write for history_delete.
      expect(capabilities.get('mcp__qrsync__prepare')).toEqual({ effect: 'read', scope: 'workspace' })
      expect(capabilities.get('mcp__qrsync__history_list')).toEqual({ effect: 'read', scope: 'workspace' })
      expect(capabilities.get('mcp__qrsync__history_delete')).toEqual({ effect: 'execute', scope: 'workspace' })

      // The route tools list carries every nine with the App binding.
      const tools = await mcp.tools('qrsync')
      expect(tools.items.map((tool) => tool.name).sort()).toEqual([
        'end',
        'frames',
        'history_delete',
        'history_list',
        'prepare',
        'save_abort',
        'save_append',
        'save_commit',
        'save_open',
      ])
      for (const tool of tools.items) {
        expect(tool.ui?.resourceUri).toBe('ui://qrsync/app')
      }

      // The App resource serves HTML even without a built bundle (placeholder).
      const resource = await mcp.readResource('qrsync', 'ui://qrsync/app')
      expect(resource.mimeType).toBe('text/html;profile=mcp-app')
      expect(resource.text).toContain('<')
    } finally {
      composed.close()
    }
  }, 30_000)
})
