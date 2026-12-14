import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type {
  McpResourceReadResult,
  McpServer,
  McpServerList,
  McpToolList,
  TestResult,
} from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerMcpRoutes } from './mcp.js'
import type { McpRoutesDeps } from './mcp.js'

/**
 * S-15 route contract for the MCP domain (9 routes, S-07 semantics): one
 * positive and one error example each — INVALID_BODY (400),
 * MCP_SERVER_NOT_FOUND (404), UPSTREAM_MCP_FAILED (502, E14), the R24 rule
 * that `test` stays 200 with `ok:false`, and the 〔2026-12-10〕App additions —
 * the R28 call union (202 ask / 200 result / app-approvals) and the R29
 * resource read (E24).
 */

const SERVER: McpServer = {
  id: 'm-1',
  name: 'echo',
  transport: 'stdio',
  command: 'node',
  args: ['echo.js'],
  enabled: true,
  status: 'connected',
}

const RESOURCE: McpResourceReadResult = {
  uri: 'ui://x/wizard',
  mimeType: 'text/html;profile=mcp-app',
  text: '<!doctype html><html><body>wizard</body></html>',
  meta: {},
}

function fakeDeps(state: { servers: McpServer[]; tools: string[]; failToolsWith?: string }): McpRoutesDeps {
  const notFound = (id: string): Error =>
    Object.assign(new Error(`server '${id}' does not exist`), { code: 'MCP_SERVER_NOT_FOUND' })
  return {
    list: async (query) => {
      const start =
        query.cursor === undefined
          ? 0
          : state.servers.findIndex((server) => server.id === query.cursor) + 1
      const items = state.servers.slice(start, start + query.limit)
      const last = items[items.length - 1]
      const list: McpServerList = {
        items,
        nextCursor:
          start + query.limit < state.servers.length && last !== undefined ? last.id : null,
      }
      return list
    },
    create: async (body) => {
      const input = body as { name?: unknown; transport?: unknown; command?: unknown }
      const server: McpServer = {
        id: `m-${state.servers.length + 1}`,
        name: typeof input.name === 'string' ? input.name : 'Created',
        transport: input.transport === 'http' ? 'http' : 'stdio',
        ...(typeof input.command === 'string' ? { command: input.command } : {}),
        enabled: true,
        status: 'connecting',
      }
      state.servers.push(server)
      return server
    },
    update: async (id, body) => {
      const found = state.servers.find((server) => server.id === id)
      if (found === undefined) throw notFound(id)
      const patch = body as { name?: string; enabled?: boolean }
      const updated: McpServer = {
        ...found,
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled, status: patch.enabled ? found.status : 'disconnected' }),
      }
      state.servers[state.servers.indexOf(found)] = updated
      return updated
    },
    remove: async (id) => {
      const index = state.servers.findIndex((server) => server.id === id)
      if (index === -1) throw notFound(id)
      state.servers.splice(index, 1)
    },
    test: async (id) => {
      if (state.servers.every((server) => server.id !== id)) throw notFound(id)
      const result: TestResult = { ok: true, latencyMs: 5 }
      return result
    },
    tools: async (id, query) => {
      if (state.servers.every((server) => server.id !== id)) throw notFound(id)
      if (state.failToolsWith !== undefined) {
        throw Object.assign(new Error(state.failToolsWith), { code: 'UPSTREAM_MCP_FAILED' })
      }
      const items = state.tools.map((name) => ({ name, description: `${name} description` }))
      const start =
        query.cursor === undefined ? 0 : items.findIndex((tool) => tool.name === query.cursor) + 1
      const page = items.slice(start, start + query.limit)
      const more = start + query.limit < items.length
      const last = page[page.length - 1]
      const list: McpToolList = {
        items: page,
        nextCursor: more && last !== undefined ? last.name : null,
      }
      return list
    },
    call: async () => {
      throw Object.assign(new Error('not used by these tests'), { code: 'UPSTREAM_MCP_FAILED' })
    },
    readResource: async (serverId, body) => {
      if (state.servers.every((server) => server.id !== serverId)) throw notFound(serverId)
      if (body.uri === 'ui://x/missing') {
        throw Object.assign(new Error('no such resource'), { code: 'RESOURCE_NOT_FOUND' })
      }
      if (body.uri === 'ui://x/blob') {
        throw Object.assign(new Error('not app content'), { code: 'RESOURCE_UNSUPPORTED' })
      }
      return RESOURCE
    },
    resolveAppApproval: async (approvalId, body) => {
      if (approvalId === 'app_none') {
        throw Object.assign(new Error('no such ask'), { code: 'APPROVAL_NOT_FOUND' })
      }
      if (approvalId === 'app_done') {
        throw Object.assign(new Error('already resolved'), { code: 'APPROVAL_CONFLICT' })
      }
      return { approvalId, decision: body.decision }
    },
  }
}

function appWith(state: { servers: McpServer[]; tools: string[]; failToolsWith?: string }): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerMcpRoutes(app, fakeDeps(state))
  return app
}

describe('MCP routes (S-15「MCP」6 条)', () => {
  it('GET /mcp/servers lists with paging', async () => {
    const state = { servers: [SERVER, { ...SERVER, id: 'm-2' }], tools: [] }
    const app = appWith(state)
    const first = await app.inject({ method: 'GET', url: '/api/v1/mcp/servers?limit=1' })
    expect(first.statusCode).toBe(200)
    expect(first.json().items.map((item: McpServer) => item.id)).toEqual(['m-1'])
    const second = await app.inject({
      method: 'GET',
      url: `/api/v1/mcp/servers?limit=1&cursor=${first.json().nextCursor}`,
    })
    expect(second.json().items.map((item: McpServer) => item.id)).toEqual(['m-2'])
    expect(second.json().nextCursor).toBeNull()
  })

  it('POST /mcp/servers creates (201) and rejects unknown fields (400)', async () => {
    const state = { servers: [], tools: [] }
    const app = appWith(state)
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers',
      payload: { name: 'echo', transport: 'stdio', command: 'node' },
    })
    expect(ok.statusCode).toBe(201)
    expect(ok.json().status).toBe('connecting')
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers',
      payload: { name: 'x', transport: 'stdio', command: 'node', extra: true },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
  })

  it('PATCH /mcp/servers/:id patches and answers 404 MCP_SERVER_NOT_FOUND', async () => {
    const state = { servers: [SERVER], tools: [] }
    const app = appWith(state)
    const ok = await app.inject({
      method: 'PATCH',
      url: '/api/v1/mcp/servers/m-1',
      payload: { enabled: false },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toMatchObject({ enabled: false, status: 'disconnected' })
    const missing = await app.inject({
      method: 'PATCH',
      url: '/api/v1/mcp/servers/m-none',
      payload: { enabled: false },
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('MCP_SERVER_NOT_FOUND')
  })

  it('DELETE /mcp/servers/:id deletes (204) and answers 404 for unknown ids', async () => {
    const state = { servers: [SERVER], tools: [] }
    const app = appWith(state)
    const ok = await app.inject({ method: 'DELETE', url: '/api/v1/mcp/servers/m-1' })
    expect(ok.statusCode).toBe(204)
    expect(state.servers).toHaveLength(0)
    const missing = await app.inject({ method: 'DELETE', url: '/api/v1/mcp/servers/m-1' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('MCP_SERVER_NOT_FOUND')
  })

  it('POST /mcp/servers/:id/test answers 200 ok:true and 404 for unknown ids', async () => {
    const state = { servers: [SERVER], tools: [] }
    const app = appWith(state)
    const ok = await app.inject({ method: 'POST', url: '/api/v1/mcp/servers/m-1/test' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ ok: true, latencyMs: 5 })
    const missing = await app.inject({ method: 'POST', url: '/api/v1/mcp/servers/m-x/test' })
    expect(missing.statusCode).toBe(404)
  })

  it('GET /mcp/servers/:id/tools lists original names and answers 502 upstream failure (E14)', async () => {
    const state: { servers: McpServer[]; tools: string[]; failToolsWith?: string } = {
      servers: [SERVER],
      tools: ['echo', 'lookup'],
    }
    const app = appWith(state)
    const ok = await app.inject({ method: 'GET', url: '/api/v1/mcp/servers/m-1/tools' })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().items).toEqual([
      { name: 'echo', description: 'echo description' },
      { name: 'lookup', description: 'lookup description' },
    ])
    expect(ok.json().nextCursor).toBeNull()
    const failing = appWith({ ...state, failToolsWith: 'unreachable' })
    const bad = await failing.inject({ method: 'GET', url: '/api/v1/mcp/servers/m-1/tools' })
    expect(bad.statusCode).toBe(502)
    expect(bad.json().error.code).toBe('UPSTREAM_MCP_FAILED')
  })
})

describe('POST /api/v1/mcp/servers/:id/tools/call（〔2026-12-03 补〕)', () => {
  /** Fake `call` seam: `echo` answers pong, `boom` is a tool-level failure. */
  function fakeWith(
    call?: McpRoutesDeps['call'],
  ): { app: ReturnType<typeof Fastify>; calls: unknown[] } {
    const state: { servers: McpServer[]; tools: string[] } = { servers: [SERVER], tools: ['echo'] }
    const calls: unknown[] = []
    const deps = fakeDeps(state)
    const withCall: McpRoutesDeps = {
      ...deps,
      call:
        call ??
        (async (serverId, body) => {
          calls.push({ serverId, body })
          if (state.servers.every((server) => server.id !== serverId)) {
            throw Object.assign(new Error('no server'), { code: 'MCP_SERVER_NOT_FOUND' })
          }
          if (body.name === 'echo') {
            return { result: { content: [{ type: 'text', text: 'pong' }], isError: false } }
          }
          if (body.name === 'boom') {
            return { result: { content: [{ type: 'text', text: 'tool-level failure' }], isError: true } }
          }
          throw Object.assign(new Error('missing'), { code: 'TOOL_NOT_FOUND' })
        }),
    }
    const app = Fastify({ logger: false })
    installErrorHandler(app)
    registerMcpRoutes(app, withCall)
    return { app, calls }
  }

  it('answers 200 with the narrowed CallToolResult', async () => {
    const { app, calls } = fakeWith()
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'echo', arguments: { text: 'ping' } },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(calls[0]).toEqual({ serverId: 'm-1', body: { name: 'echo', arguments: { text: 'ping' } } })
  })

  it('keeps an isError:true tool result at 200', async () => {
    const { app } = fakeWith()
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'boom' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({
      content: [{ type: 'text', text: 'tool-level failure' }],
      isError: true,
    })
  })

  it('rejects an invalid body with 400 INVALID_BODY', async () => {
    const { app } = fakeWith()
    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { arguments: {} },
    })
    expect(missing.statusCode).toBe(400)
    expect(missing.json().error.code).toBe('INVALID_BODY')
    const unknownField = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'echo', extra: 1 },
    })
    expect(unknownField.statusCode).toBe(400)
    expect(unknownField.json().error.code).toBe('INVALID_BODY')
  })

  it('answers 404 MCP_SERVER_NOT_FOUND and 404 TOOL_NOT_FOUND', async () => {
    const { app } = fakeWith()
    const noServer = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-x/tools/call',
      payload: { name: 'echo' },
    })
    expect(noServer.statusCode).toBe(404)
    expect(noServer.json().error.code).toBe('MCP_SERVER_NOT_FOUND')
    const noTool = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'missing' },
    })
    expect(noTool.statusCode).toBe(404)
    expect(noTool.json().error.code).toBe('TOOL_NOT_FOUND')
  })

  it('answers 502 UPSTREAM_MCP_FAILED and UPSTREAM_TIMEOUT', async () => {
    const { app: failing } = fakeWith(
      async () => {
        throw Object.assign(new Error('upstream exploded'), { code: 'UPSTREAM_MCP_FAILED' })
      },
    )
    const upstream = await failing.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'echo' },
    })
    expect(upstream.statusCode).toBe(502)
    expect(upstream.json().error.code).toBe('UPSTREAM_MCP_FAILED')

    const { app: timing } = fakeWith(
      async () => {
        throw Object.assign(new Error('deadline'), { code: 'UPSTREAM_TIMEOUT' })
      },
    )
    const timeout = await timing.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'echo' },
    })
    expect(timeout.statusCode).toBe(502)
    expect(timeout.json().error.code).toBe('UPSTREAM_TIMEOUT')
  })

  it('answers 202 with the pending ask and passes every body field through (E22 route half)', async () => {
    const calls: unknown[] = []
    const { app } = fakeWith(async (serverId, body) => {
      calls.push({ serverId, body })
      return { pending: { approvalId: 'app_1', options: ['allow-once', 'deny'] } }
    })
    const ask = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'split', arguments: { plan: {} }, sessionId: 's_1' },
    })
    expect(ask.statusCode).toBe(202)
    expect(ask.json()).toEqual({ approvalId: 'app_1', options: ['allow-once', 'deny'] })
    expect(calls[0]).toEqual({
      serverId: 'm-1',
      body: { name: 'split', arguments: { plan: {} }, sessionId: 's_1' },
    })

    const { app: retry } = fakeWith(async (_serverId, body) => {
      expect(body.approvalId).toBe('app_1')
      return { result: { content: [{ type: 'text', text: 'split done' }], isError: false } }
    })
    const done = await retry.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'split', arguments: { plan: {} }, sessionId: 's_1', approvalId: 'app_1' },
    })
    expect(done.statusCode).toBe(200)
    expect(done.json()).toEqual({ content: [{ type: 'text', text: 'split done' }], isError: false })
  })

  it('〔2026-12-11 修订 · 卡 R8.5〕accepts sessionId: null (the tools-page App) and hands it to deps.call', async () => {
    const calls: unknown[] = []
    const { app } = fakeWith(async (serverId, body) => {
      calls.push({ serverId, body })
      return { result: { content: [{ type: 'text', text: 'pong' }], isError: false } }
    })
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/tools/call',
      payload: { name: 'echo', sessionId: null },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(calls[0]).toEqual({ serverId: 'm-1', body: { name: 'echo', sessionId: null } })
  })

  it('maps every R28/R29/R31 service code to its HTTP status', async () => {
    const codes: Array<[string, number]> = [
      ['MCP_SERVER_BUILTIN', 409],
      ['PERMISSION_DENIED', 403],
      ['APPROVAL_NOT_FOUND', 404],
      ['APPROVAL_CONFLICT', 409],
      ['SESSION_NOT_FOUND', 404],
      ['RESOURCE_NOT_FOUND', 404],
      ['RESOURCE_UNSUPPORTED', 415],
    ]
    for (const [code, status] of codes) {
      const { app } = fakeWith(async () => {
        throw Object.assign(new Error(`coded ${code}`), { code })
      })
      const answer = await app.inject({
        method: 'POST',
        url: '/api/v1/mcp/servers/m-1/tools/call',
        payload: { name: 'split', sessionId: 's_1' },
      })
      expect(answer.statusCode, code).toBe(status)
      expect(answer.json().error.code, code).toBe(code)
    }
  })
})
