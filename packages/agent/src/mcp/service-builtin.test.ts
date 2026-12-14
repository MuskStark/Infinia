import { describe, expect, it } from 'vitest'

import type { McpReadResourceResult } from '@infinia/v2-protocol'

import { MCP_BUILTIN_ENABLED_PREFIX } from './service-builtin.js'
import { frameOf, listing, setupService } from './testing.js'
import type { SetupResult } from './testing.js'

/**
 * S-07 R31/R29/R22 route semantics (〔2026-12-10 修订〕, card R6.4 §5): the
 * built-in server records (E25), the App HTML resource read (E24) and the
 * tools listing with its `ui` bindings.
 */

function builtinSetup(): SetupResult {
  return setupService({ builtins: [{ id: 'b1', name: 'Excel' }] })
}

describe('McpServerService builtin records (R31/E25)', () => {
  it('lists the builtin after the user records with its live status (E25)', async () => {
    const { service, runtime } = builtinSetup()
    const { server } = await service.create({ name: 'user', transport: 'stdio', command: 'a' })
    runtime.emitState('b1', { state: 'connected' })
    const page = await service.list()
    expect(page.items).toEqual([
      expect.objectContaining({ id: server.id, transport: 'stdio' }),
      { id: 'b1', name: 'Excel', transport: 'builtin', enabled: true, status: 'connected' },
    ])
    expect(page.nextCursor).toBeNull()
  })

  it('rejects creating a builtin transport and removing a builtin (R31/E25)', async () => {
    const { service } = builtinSetup()
    await expect(service.create({ name: 'x', transport: 'builtin' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'transport',
    })
    await expect(service.remove('b1')).rejects.toMatchObject({ code: 'MCP_SERVER_BUILTIN' })
  })

  it('rejects builtin PATCH fields other than enabled with their path (E25)', async () => {
    const { service } = builtinSetup()
    await expect(service.update('b1', { name: 'x' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'name',
    })
    await expect(service.update('b1', { enabled: true, command: 'a' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'command',
    })
  })

  it('persists the enabled flag, applies the builtin config and publishes (E25)', async () => {
    const { service, runtime, store, published } = builtinSetup()
    runtime.emitState('b1', { state: 'connected' })
    published.length = 0
    const updated = await service.update('b1', { enabled: false })
    expect(updated.server).toEqual({
      id: 'b1',
      name: 'Excel',
      transport: 'builtin',
      enabled: false,
      status: 'disconnected',
    })
    expect(runtime.applied.at(-1)).toEqual({ serverId: 'b1', config: { transport: 'builtin' }, enabled: false })
    expect(await store.get(`${MCP_BUILTIN_ENABLED_PREFIX}b1/enabled`)).toBe(false)
    expect(published).toContain('mcp.server.updated:b1:disconnected')
    // Re-enabling reconnects with the same builtin config.
    await service.update('b1', { enabled: true })
    expect(runtime.applied.at(-1)).toEqual({ serverId: 'b1', config: { transport: 'builtin' }, enabled: true })
    // The disable's own CRUD frame carries the post-transition state.
    expect(frameOf(updated.event)).toEqual({ serverId: 'b1', status: 'disconnected' })
  })

  it('probes instantly and names builtins (R31)', async () => {
    const { service } = builtinSetup()
    await expect(service.test('b1')).resolves.toEqual({ ok: true, latencyMs: 0 })
    await expect(service.name('b1')).resolves.toBe('Excel')
    await expect(service.test('m-none')).rejects.toMatchObject({ code: 'MCP_SERVER_NOT_FOUND' })
  })

  it('restore re-applies every builtin with its persisted flag (E25 restart)', async () => {
    const { service, runtime, store } = builtinSetup()
    await store.set(`${MCP_BUILTIN_ENABLED_PREFIX}b1/enabled`, false)
    await service.restore()
    expect(runtime.applied).toEqual([{ serverId: 'b1', config: { transport: 'builtin' }, enabled: false }])
    // Without a persisted flag the default is enabled.
    await store.delete(`${MCP_BUILTIN_ENABLED_PREFIX}b1/enabled`)
    runtime.applied.length = 0
    await service.restore()
    expect(runtime.applied).toEqual([{ serverId: 'b1', config: { transport: 'builtin' }, enabled: true }])
  })
})

describe('McpServerService.readResource (R29/E24)', () => {
  const WIZARD: McpReadResourceResult = {
    ok: true,
    uri: 'ui://x/wizard',
    mimeType: 'text/html;profile=mcp-app',
    text: '<html><body>App</body></html>',
    meta: {},
  }

  it('reads the App HTML verbatim, meta included (E24 first read)', async () => {
    const { service, runtime } = setupService()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.enqueueReadResults({ ...WIZARD, meta: { csp: { resourceDomains: [] } } })
    const read = await service.readResource(server.id, 'ui://x/wizard')
    expect(read).toEqual({
      uri: 'ui://x/wizard',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><body>App</body></html>',
      meta: { csp: { resourceDomains: [] } },
    })
    expect(runtime.reads[0]).toMatchObject({ serverId: server.id, uri: 'ui://x/wizard' })
    expect(runtime.connects).toHaveLength(0)
  })

  it('connects a disconnected server first and fails the route when that fails (R29)', async () => {
    const { service, runtime } = setupService()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.enqueueReadResults(WIZARD)
    await service.readResource(server.id, 'ui://x/wizard')
    expect(runtime.connects).toHaveLength(1)
    const failing = await service.create({ name: 'bad', transport: 'http', url: 'http://127.0.0.1:9/mcp' })
    runtime.connectFailWith = 'unreachable'
    await expect(service.readResource(failing.server.id, 'ui://x/wizard')).rejects.toMatchObject({
      code: 'UPSTREAM_MCP_FAILED',
    })
  })

  it('maps the port error codes one-to-one (MCP_NOT_CONNECTED → UPSTREAM_MCP_FAILED)', async () => {
    const { service, runtime } = setupService()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.enqueueReadResults({ ok: false, error: { code: 'MCP_NOT_CONNECTED', message: 'dropped' } })
    await expect(service.readResource(server.id, 'ui://x/wizard')).rejects.toMatchObject({
      code: 'UPSTREAM_MCP_FAILED',
      message: 'dropped',
    })
    runtime.enqueueReadResults({ ok: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'missing' } })
    await expect(service.readResource(server.id, 'ui://x/missing')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    })
    runtime.enqueueReadResults({ ok: false, error: { code: 'UPSTREAM_TIMEOUT', message: 'timed out' } })
    await expect(service.readResource(server.id, 'ui://x/wizard')).rejects.toMatchObject({
      code: 'UPSTREAM_TIMEOUT',
    })
  })

  it('rejects a wrong MIME and an over-2-MiB text with RESOURCE_UNSUPPORTED (E24)', async () => {
    const { service, runtime } = setupService()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.enqueueReadResults({ ...WIZARD, mimeType: 'text/plain' })
    await expect(service.readResource(server.id, 'ui://x/wizard')).rejects.toMatchObject({
      code: 'RESOURCE_UNSUPPORTED',
    })
    runtime.enqueueReadResults({ ...WIZARD, text: 'a'.repeat(2 * 1024 * 1024 + 1) })
    await expect(service.readResource(server.id, 'ui://x/wizard')).rejects.toMatchObject({
      code: 'RESOURCE_UNSUPPORTED',
    })
    // Exactly 2 MiB passes.
    runtime.enqueueReadResults({ ...WIZARD, text: 'a'.repeat(2 * 1024 * 1024) })
    await expect(service.readResource(server.id, 'ui://x/wizard')).resolves.toMatchObject({ uri: 'ui://x/wizard' })
  })

  it('answers MCP_SERVER_NOT_FOUND for unknown servers', async () => {
    const { service } = setupService()
    await expect(service.readResource('m-none', 'ui://x/wizard')).rejects.toMatchObject({
      code: 'MCP_SERVER_NOT_FOUND',
    })
  })
})

describe('McpServerService.tools with App bindings (R22)', () => {
  it('lists the ui binding (visibility when present) and includes app-only tools', async () => {
    const { service, runtime } = setupService()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.setTools(server.id, [
      listing('analyze', { ui: { resourceUri: 'ui://x/wizard' }, annotations: { readOnlyHint: true } }),
      listing('app-only', { ui: { resourceUri: 'ui://x/panel', visibility: ['app'] } }),
      listing('plain'),
      listing('odd', { ui: { resourceUri: 'https://not-ui' } }),
    ])
    const page = await service.tools(server.id)
    expect(page.items).toEqual([
      { name: 'analyze', description: 'analyze description', ui: { resourceUri: 'ui://x/wizard' } },
      {
        name: 'app-only',
        description: 'app-only description',
        ui: { resourceUri: 'ui://x/panel', visibility: ['app'] },
      },
      { name: 'plain', description: 'plain description' },
      { name: 'odd', description: 'odd description' },
    ])
    expect(page.nextCursor).toBeNull()
  })
})
