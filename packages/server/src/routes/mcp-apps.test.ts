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
 * S-07 R29/R28 route contracts (〔2026-12-10〕, card R6.5 — split out of
 * `mcp.test.ts` for the 500-line rule): the App resource read (E24) and the
 * app-approvals answer (E22) — one positive and one error path each, with
 * the exact error codes of the route table.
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

/** Minimal deps: one connected server, one resource, two ask records. */
function fakeDeps(): McpRoutesDeps {
  const notFound = (id: string): Error =>
    Object.assign(new Error(`server '${id}' does not exist`), { code: 'MCP_SERVER_NOT_FOUND' })
  return {
    list: async () => ({ items: [SERVER], nextCursor: null }) satisfies McpServerList,
    create: async () => SERVER,
    update: async () => SERVER,
    remove: async () => {},
    test: async () => ({ ok: true, latencyMs: 5 }) satisfies TestResult,
    tools: async () => ({ items: [], nextCursor: null }) satisfies McpToolList,
    call: async () => {
      throw Object.assign(new Error('not used by these tests'), { code: 'UPSTREAM_MCP_FAILED' })
    },
    readResource: async (serverId, body) => {
      if (SERVER.id !== serverId) throw notFound(serverId)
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

function appWith(): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerMcpRoutes(app, fakeDeps())
  return app
}

describe('POST /api/v1/mcp/servers/:id/resources/read (S-07 R29, E24)', () => {
  it('returns the App HTML resource (200) and points 400 at the uri field', async () => {
    const app = appWith()
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/resources/read',
      payload: { uri: 'ui://x/wizard' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual(RESOURCE)
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/resources/read',
      payload: { uri: 'file:///etc/passwd' },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    expect(bad.json().error.details).toEqual({ path: 'uri' })
  })

  it('answers 404 for an unknown server or uri and 415 for unsupported content', async () => {
    const app = appWith()
    const noServer = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-x/resources/read',
      payload: { uri: 'ui://x/wizard' },
    })
    expect(noServer.statusCode).toBe(404)
    expect(noServer.json().error.code).toBe('MCP_SERVER_NOT_FOUND')
    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/resources/read',
      payload: { uri: 'ui://x/missing' },
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('RESOURCE_NOT_FOUND')
    const blob = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/servers/m-1/resources/read',
      payload: { uri: 'ui://x/blob' },
    })
    expect(blob.statusCode).toBe(415)
    expect(blob.json().error.code).toBe('RESOURCE_UNSUPPORTED')
  })
})

describe('POST /api/v1/mcp/app-approvals/:id (S-07 R28, E22)', () => {
  it('settles an ask (200) and rejects invalid bodies with 400', async () => {
    const app = appWith()
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_1',
      payload: { decision: 'allow-once' },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ approvalId: 'app_1', decision: 'allow-once' })
    const denied = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_2',
      payload: { decision: 'deny' },
    })
    expect(denied.statusCode).toBe(200)
    expect(denied.json()).toEqual({ approvalId: 'app_2', decision: 'deny' })
    const bad = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_3',
      payload: { decision: 'allow-always' },
    })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().error.code).toBe('INVALID_BODY')
    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_3',
      payload: { decision: 'allow-once', extra: 1 },
    })
    expect(unknown.statusCode).toBe(400)
    expect(unknown.json().error.code).toBe('INVALID_BODY')
  })

  it('answers 404 APPROVAL_NOT_FOUND and 409 APPROVAL_CONFLICT', async () => {
    const app = appWith()
    const missing = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_none',
      payload: { decision: 'allow-once' },
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().error.code).toBe('APPROVAL_NOT_FOUND')
    const settled = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp/app-approvals/app_done',
      payload: { decision: 'deny' },
    })
    expect(settled.statusCode).toBe(409)
    expect(settled.json().error.code).toBe('APPROVAL_CONFLICT')
  })
})
