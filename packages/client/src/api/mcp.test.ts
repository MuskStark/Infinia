import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// MCP routes: stdio/http servers, tests answering 200 (R24), tools listing
// with the 502 UPSTREAM_MCP_FAILED failure.

const SERVER = {
  id: 'm-1',
  name: '文件工具',
  transport: 'stdio',
  command: 'uvx',
  args: ['mcp-server'],
  enabled: true,
  status: 'connected',
}

const TOOL = { name: 'read_file', description: '读文件' }

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('mcp api', () => {
  it('lists servers with pagination', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { items: [SERVER], nextCursor: null }),
    )
    const list = await api.mcp.listMcpServers({ limit: 20 })
    expect(list.items[0]!.transport).toBe('stdio')
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/servers')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('20')
  })

  it('creates an http server with url and headers', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, { ...SERVER, transport: 'http', command: undefined, url: 'http://127.0.0.1:9000/mcp' }))
    const created = await api.mcp.createMcpServer({
      name: '文件工具',
      transport: 'http',
      url: 'http://127.0.0.1:9000/mcp',
      headers: { Authorization: 'Bearer x' },
      enabled: true,
    })
    expect(created.url).toBe('http://127.0.0.1:9000/mcp')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      name: '文件工具',
      transport: 'http',
      url: 'http://127.0.0.1:9000/mcp',
      headers: { Authorization: 'Bearer x' },
      enabled: true,
    })
  })

  it('patches and deletes a server', async () => {
    const { api, requests } = withApi((request) =>
      request.method === 'DELETE'
        ? new Response(null, { status: 204 })
        : jsonResponse(200, { ...SERVER, enabled: false }),
    )
    const patched = await api.mcp.updateMcpServer('m-1', { enabled: false })
    expect(patched.enabled).toBe(false)
    await expect(api.mcp.deleteMcpServer('m-1')).resolves.toBeUndefined()
  })

  it('tests a server with the 200 + ok contract (R24)', async () => {
    const { api } = withApi(() => jsonResponse(200, { ok: true, latencyMs: 12 }))
    const result = await api.mcp.testMcpServer('m-1')
    expect(result.ok).toBe(true)
    expect(result.latencyMs).toBe(12)
  })

  it('lists tools and reports UPSTREAM_MCP_FAILED when unreachable', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/tools')
        ? envelopeError(502, 'UPSTREAM_MCP_FAILED', 'server unreachable')
        : jsonResponse(200, { items: [TOOL], nextCursor: null }),
    )
    await expect(api.mcp.listMcpTools('m-1', { cursor: 'c1' })).rejects.toMatchObject({
      status: 502,
      code: 'UPSTREAM_MCP_FAILED',
    })
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/servers/m-1/tools')
  })

  it('reports MCP_SERVER_NOT_FOUND (route table)', async () => {
    const { api } = withApi(() => envelopeError(404, 'MCP_SERVER_NOT_FOUND', 'no such server'))
    await expect(api.mcp.testMcpServer('mcp_missing')).rejects.toMatchObject({
      status: 404,
      code: 'MCP_SERVER_NOT_FOUND',
    })
  })

  it('calls a tool and posts the narrowed body (〔2026-12-03 补〕)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, { content: [{ type: 'text', text: 'pong' }], isError: false }),
    )
    const result = await api.mcp.callMcpTool('m-1', { name: 'echo', arguments: { text: 'ping' } })
    expect(result).toEqual({ content: [{ type: 'text', text: 'pong' }], isError: false })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/servers/m-1/tools/call')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ name: 'echo', arguments: { text: 'ping' } })
  })

  it('surfaces TOOL_NOT_FOUND from the call route', async () => {
    const { api } = withApi(() => envelopeError(404, 'TOOL_NOT_FOUND', 'no such tool'))
    await expect(api.mcp.callMcpTool('m-1', { name: 'missing' })).rejects.toMatchObject({
      status: 404,
      code: 'TOOL_NOT_FOUND',
    })
  })

  it('reads an App resource and posts the ui:// uri (R29/E24)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, {
        uri: 'ui://x/wizard',
        mimeType: 'text/html;profile=mcp-app',
        text: '<html><body>wizard</body></html>',
        meta: {},
      }),
    )
    const result = await api.mcp.readResource('m-1', 'ui://x/wizard')
    expect(result.mimeType).toBe('text/html;profile=mcp-app')
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/servers/m-1/resources/read')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ uri: 'ui://x/wizard' })
  })

  it('surfaces RESOURCE_NOT_FOUND from the resource route (E24)', async () => {
    const { api } = withApi(() => envelopeError(404, 'RESOURCE_NOT_FOUND', 'no such resource'))
    await expect(api.mcp.readResource('m-1', 'ui://x/missing')).rejects.toMatchObject({
      status: 404,
      code: 'RESOURCE_NOT_FOUND',
    })
  })

  it('maps an HTTP 202 ask to kind pending and a 200 to kind result (R28/E22)', async () => {
    const { api, requests } = withApi((request) => {
      const body = JSON.parse(request.bodyText!) as { sessionId?: string; approvalId?: string }
      if (body.approvalId !== undefined) {
        return jsonResponse(200, { content: [{ type: 'text', text: 'split done' }], isError: false })
      }
      return jsonResponse(202, { approvalId: 'app_1', options: ['allow-once', 'deny'] })
    })
    const ask = await api.mcp.callToolFromApp('m-1', {
      name: 'split',
      arguments: { plan: {} },
      sessionId: 's_1',
    })
    expect(ask).toEqual({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] })
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/servers/m-1/tools/call')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      name: 'split',
      arguments: { plan: {} },
      sessionId: 's_1',
    })
    const done = await api.mcp.callToolFromApp('m-1', {
      name: 'split',
      arguments: { plan: {} },
      sessionId: 's_1',
      approvalId: 'app_1',
    })
    expect(done).toEqual({
      kind: 'result',
      result: { content: [{ type: 'text', text: 'split done' }], isError: false },
    })
  })

  it('〔2026-12-11 修订 · 卡 R8.5〕carries sessionId: null on the wire for the tools-page App', async () => {
    const { api, requests } = withApi((request) => {
      const body = JSON.parse(request.bodyText!) as { sessionId?: string | null; approvalId?: string }
      if (body.sessionId === null && body.approvalId === undefined) {
        return jsonResponse(202, { approvalId: 'app_1', options: ['allow-once', 'deny'] })
      }
      return jsonResponse(200, { content: [{ type: 'text', text: 'split done' }], isError: false })
    })
    const ask = await api.mcp.callToolFromApp('m-1', { name: 'analyze', sessionId: null })
    expect(ask).toEqual({ kind: 'pending', approvalId: 'app_1', options: ['allow-once', 'deny'] })
    // The null must reach the server as null — not '' and not a stripped field.
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ name: 'analyze', sessionId: null })
    const done = await api.mcp.callToolFromApp('m-1', {
      name: 'analyze',
      sessionId: null,
      approvalId: 'app_1',
    })
    expect(done).toEqual({
      kind: 'result',
      result: { content: [{ type: 'text', text: 'split done' }], isError: false },
    })
  })

  it('propagates the coded 403/409/404 failures of the App call (R28)', async () => {
    const { api } = withApi(() => envelopeError(403, 'PERMISSION_DENIED', 'denied'))
    await expect(
      api.mcp.callToolFromApp('m-1', { name: 'split', sessionId: 's_1' }),
    ).rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' })
  })

  it('answers an App ask through app-approvals and surfaces its codes (R28/E22)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { approvalId: 'app_1', decision: 'deny' }))
    const answer = await api.mcp.resolveAppApproval('app_1', 'deny')
    expect(answer).toEqual({ approvalId: 'app_1', decision: 'deny' })
    expect(requests[0]!.url.pathname).toBe('/api/v1/mcp/app-approvals/app_1')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ decision: 'deny' })
    const { api: conflict } = withApi(() => envelopeError(409, 'APPROVAL_CONFLICT', 'already answered'))
    await expect(conflict.mcp.resolveAppApproval('app_1', 'allow-once')).rejects.toMatchObject({
      status: 409,
      code: 'APPROVAL_CONFLICT',
    })
  })
})
