import { describe, expect, it } from 'vitest'

import { ECHO_TOOLS, flush, frameOf, setupService } from './testing.js'
import type { SetupResult } from './testing.js'
import { McpServerService } from './service.js'

/**
 * S-07 service behavior: R18 CRUD validation and side effects, the
 * `mcp.server.updated` frames (returned and published), the E6/E1 projection
 * into the registry catalog, R19 test probing and the R20 tools listing.
 * The R31/R29/R22 route semantics live in `service-builtin.test.ts`, the R28
 * forwarding in `service-call.test.ts`; the fake runtime lives in
 * `testing.ts` (500-line rule).
 */

function setup(options: { builtins?: Array<{ id: string; name: string }> } = {}): SetupResult {
  return setupService(options)
}

describe('McpServerService.create (R18)', () => {
  it('persists an m-prefixed server, applies it enabled and returns the frame', async () => {
    const { service, runtime, store, published } = setup()
    const { server, event } = await service.create({
      name: 'echo',
      transport: 'stdio',
      command: './echo.js',
      args: ['--x'],
    })
    expect(server.id).toMatch(/^[a-z0-9-]{1,64}$/)
    expect(server.id.startsWith('m')).toBe(true)
    expect(server.enabled).toBe(true)
    expect(server.status).toBe('connecting')
    expect(event.type).toBe('mcp.server.updated')
    expect(frameOf(event)).toEqual({ serverId: server.id, status: 'connecting' })
    expect(published).toContain(`mcp.server.updated:${server.id}:connecting`)
    expect(runtime.applied).toEqual([
      {
        serverId: server.id,
        config: { transport: 'stdio', command: './echo.js', args: ['--x'] },
        enabled: true,
      },
    ])
    const stored = await store.get(`mcp/servers/item/${server.id}`)
    expect(stored).not.toBeNull()
  })

  it('rejects stdio without command, cross-field args/url/headers and bad urls', async () => {
    const { service } = setup()
    await expect(service.create({ name: 'x', transport: 'stdio' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'command',
    })
    await expect(
      service.create({ name: 'x', transport: 'http', url: 'http://a/mcp', args: ['x'] }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'args' })
    await expect(
      service.create({ name: 'x', transport: 'stdio', command: 'a', url: 'http://a' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'url' })
    await expect(service.create({ name: 'x', transport: 'http' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'url',
    })
    await expect(
      service.create({ name: 'x', transport: 'http', url: 'ftp://a' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'url' })
    await expect(
      service.create({ name: 'x', transport: 'http', url: 'http://a', headers: { '': 'v' } }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'headers' })
  })

  it('creates disabled servers without emitting a connecting frame (E5 pre-state)', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({
      name: 'off',
      transport: 'stdio',
      command: 'a',
      enabled: false,
    })
    expect(server.status).toBe('disconnected')
    expect(runtime.applied.at(-1)?.enabled).toBe(false)
  })
})

describe('McpServerService.update/remove (R18)', () => {
  async function created(service: McpServerService): Promise<string> {
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    return server.id
  }

  it('disables → disconnects (frame), renames without touching the connection', async () => {
    const { service, runtime, published } = setup()
    const id = await created(service)
    published.length = 0
    const disabled = await service.update(id, { enabled: false })
    expect(disabled.server.enabled).toBe(false)
    expect(disabled.server.status).toBe('disconnected')
    expect(runtime.applied.at(-1)?.enabled).toBe(false)
    // The disable emits the transition frame (runtime) plus the CRUD frame.
    expect(published.filter((frame) => frame === `mcp.server.updated:${id}:disconnected`).length)
      .toBeGreaterThanOrEqual(1)

    published.length = 0
    const renamed = await service.update(id, { name: 'renamed' })
    expect(renamed.server.name).toBe('renamed')
    // Rename-only: exactly one frame with the unchanged live status, and the
    // runtime stays disabled (no reconnect).
    expect(published).toEqual([`mcp.server.updated:${id}:disconnected`])
    expect(runtime.applied.at(-1)?.enabled).toBe(false)
  })

  it('reconnects with the new config when connection fields change', async () => {
    const { service, runtime } = setup()
    const id = await created(service)
    const updated = await service.update(id, { command: 'b', args: ['--y'] })
    expect(updated.server.command).toBe('b')
    expect(runtime.applied.at(-1)).toEqual({
      serverId: id,
      config: { transport: 'stdio', command: 'b', args: ['--y'] },
      enabled: true,
    })
  })

  it('rejects unknown ids and invalid merged bodies', async () => {
    const { service } = setup()
    await expect(service.update('m-none', { enabled: false })).rejects.toMatchObject({
      code: 'MCP_SERVER_NOT_FOUND',
    })
    const id = await created(service)
    await expect(service.update(id, { command: '' })).rejects.toMatchObject({
      code: 'INVALID_BODY',
      path: 'command',
    })
  })

  it('deletes: forgets the runtime, drops the record and emits disconnected', async () => {
    const { service, runtime, store, published } = setup()
    const id = await created(service)
    const { event } = await service.remove(id)
    expect(frameOf(event)).toEqual({ serverId: id, status: 'disconnected' })
    expect(runtime.forgotten).toEqual([id])
    expect(await store.get(`mcp/servers/item/${id}`)).toBeNull()
    await expect(service.remove(id)).rejects.toMatchObject({ code: 'MCP_SERVER_NOT_FOUND' })
    expect(published).toContain(`mcp.server.updated:${id}:disconnected`)
  })
})

describe('McpServerService projection (E1/E6)', () => {
  it('projects connected tools into the registry catalog with the hint mapping', async () => {
    const { service, runtime, registry } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.emitTools(server.id, ECHO_TOOLS)
    await flush()
    const snapshot = registry.snapshot()
    const names = snapshot.map((entry) => entry.name)
    expect(names).toContain(`mcp__${server.id}__echo`)
    expect(names).toContain(`mcp__${server.id}__lookup`)
    const lookup = snapshot.find((entry) => entry.name === `mcp__${server.id}__lookup`)
    expect(lookup?.capability).toEqual({ effect: 'read', scope: 'outside' })
    const echo = snapshot.find((entry) => entry.name === `mcp__${server.id}__echo`)
    expect(echo?.capability).toEqual({ effect: 'execute', scope: 'outside' })
    expect(echo?.parameters).toMatchObject({ type: 'object' })
  })

  it('drops projections when the connection fails and re-projects on recovery (E4)', async () => {
    const { service, runtime, registry } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.emitTools(server.id, ECHO_TOOLS)
    await flush()
    expect(registry.snapshot()).toHaveLength(2)
    runtime.emitState(server.id, { state: 'failed', detail: 'crash' })
    expect(registry.snapshot()).toHaveLength(0)
    runtime.emitState(server.id, { state: 'connected' })
    runtime.emitTools(server.id, ECHO_TOOLS)
    await flush()
    expect(registry.snapshot()).toHaveLength(2)
  })
})

describe('McpServerService.test/tools (R19/R20)', () => {
  it('probes once for the test route and reports unknown servers (R19)', async () => {
    const { service } = setup()
    await expect(service.test('m-none')).rejects.toMatchObject({ code: 'MCP_SERVER_NOT_FOUND' })
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    const ok = await service.test(server.id)
    expect(ok).toEqual({ ok: true, latencyMs: 4 })
  })

  it('lists tools after connecting; upstream failure answers 502 (R20/E14)', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.setTools(server.id, ECHO_TOOLS)
    const page = await service.tools(server.id, { limit: 1 })
    expect(page.items).toEqual([{ name: 'echo', description: 'Echo' }])
    expect(page.nextCursor).toBe('echo')

    const second = await service.create({ name: 'bad', transport: 'http', url: 'http://127.0.0.1:9/mcp' })
    runtime.connectFailWith = 'unreachable'
    await expect(service.tools(second.server.id, {})).rejects.toMatchObject({
      code: 'UPSTREAM_MCP_FAILED',
    })
  })

  it('answers MCP_SERVER_NOT_FOUND for unknown ids', async () => {
    const { service } = setup()
    await expect(service.tools('m-none', {})).rejects.toMatchObject({
      code: 'MCP_SERVER_NOT_FOUND',
    })
  })
})

describe('McpServerService.callToolUnchecked (〔2026-12-03 补〕 tools/call route)', () => {
  it('calls the raw-named tool and returns the narrowed content/isError result', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.setTools(server.id, ECHO_TOOLS)
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'pong' }] })
    const result = await service.callToolUnchecked(server.id, 'echo', { text: 'ping' })
    expect(result).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(runtime.calls[0]).toMatchObject({ serverId: server.id, tool: 'echo', args: { text: 'ping' } })
    expect(runtime.connects).toHaveLength(0) // already connected → no connect attempt
  })

  it('wraps a non-array output into one text block', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.setTools(server.id, ECHO_TOOLS)
    runtime.enqueueCallResults({ ok: true, output: { done: true } })
    const result = await service.callToolUnchecked(server.id, 'echo', {})
    expect(result.content).toEqual([{ type: 'text', text: '{"done":true}' }])
    expect(result.isError).toBe(false)
  })

  it('surfaces an upstream isError:true result as 200 content with isError (CallToolResult)', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.setTools(server.id, ECHO_TOOLS)
    runtime.enqueueCallResults({ ok: false, error: { code: 'TOOL_EXEC_FAILED', message: 'tool-level failure' } })
    const result = await service.callToolUnchecked(server.id, 'echo', {})
    expect(result).toEqual({ content: [{ type: 'text', text: 'tool-level failure' }], isError: true })
  })

  it('answers TOOL_NOT_FOUND when the server does not expose the tool (404)', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.setTools(server.id, ECHO_TOOLS)
    await expect(service.callToolUnchecked(server.id, 'missing', {})).rejects.toMatchObject({
      code: 'TOOL_NOT_FOUND',
    })
    expect(runtime.calls).toHaveLength(0)
  })

  it('answers MCP_SERVER_NOT_FOUND for unknown ids', async () => {
    const { service } = setup()
    await expect(service.callToolUnchecked('m-none', 'echo', {})).rejects.toMatchObject({
      code: 'MCP_SERVER_NOT_FOUND',
    })
  })

  it('connects a disconnected server first; upstream failure stays 502 UPSTREAM_MCP_FAILED', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.setTools(server.id, ECHO_TOOLS)
    runtime.enqueueCallResults({ ok: true, output: [{ type: 'text', text: 'after-connect' }] })
    const result = await service.callToolUnchecked(server.id, 'echo', {})
    expect(runtime.connects).toHaveLength(1)
    expect(result).toEqual({ content: [{ type: 'text', text: 'after-connect' }], isError: false })

    const failing = await service.create({ name: 'bad', transport: 'http', url: 'http://127.0.0.1:9/mcp' })
    runtime.connectFailWith = 'unreachable'
    await expect(service.callToolUnchecked(failing.server.id, 'echo', {})).rejects.toMatchObject({
      code: 'UPSTREAM_MCP_FAILED',
    })
  })

  it('maps the deadline to UPSTREAM_TIMEOUT (502)', async () => {
    const { service, runtime } = setup()
    const { server } = await service.create({ name: 'echo', transport: 'stdio', command: 'a' })
    runtime.emitState(server.id, { state: 'connected' })
    runtime.setTools(server.id, ECHO_TOOLS)
    runtime.enqueueCallResults({ ok: false, error: { code: 'UPSTREAM_TIMEOUT', message: 'timed out' } })
    await expect(service.callToolUnchecked(server.id, 'echo', {})).rejects.toMatchObject({
      code: 'UPSTREAM_TIMEOUT',
    })
  })
})

describe('McpServerService.list (S-15)', () => {
  it('merges live status and paginates by id', async () => {
    const { service, runtime } = setup()
    const first = await service.create({ name: 'one', transport: 'stdio', command: 'a' })
    const second = await service.create({ name: 'two', transport: 'stdio', command: 'b' })
    runtime.emitState(second.server.id, { state: 'connected' })
    const page = await service.list({ limit: 1 })
    expect(page.items.map((item) => item.id)).toEqual([first.server.id])
    expect(page.items[0]?.status).toBe('connecting')
    const next = await service.list({ cursor: page.nextCursor ?? undefined, limit: 5 })
    expect(next.items.map((item) => item.id)).toEqual([second.server.id])
    expect(next.items[0]?.status).toBe('connected')
  })
})
