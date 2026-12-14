import { describe, expect, it } from 'vitest'

import { FakeMcpPort } from './mcp.js'

const TOOLS = [
  {
    name: 'search',
    description: 'Search the web',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  },
]

describe('FakeMcpPort', () => {
  it('tracks the connection lifecycle and status', async () => {
    const mcp = new FakeMcpPort()
    await expect(mcp.status('srv_1')).resolves.toEqual({ state: 'disconnected' })
    await mcp.connect('srv_1')
    await expect(mcp.status('srv_1')).resolves.toEqual({ state: 'connected' })
    mcp.setState('srv_1', 'failed', 'handshake timeout')
    await expect(mcp.status('srv_1')).resolves.toEqual({ state: 'failed', detail: 'handshake timeout' })
    await mcp.disconnect('srv_1')
    await expect(mcp.status('srv_1')).resolves.toEqual({ state: 'disconnected' })
    expect(mcp.connections).toEqual(['srv_1'])
    expect(mcp.disconnections).toEqual(['srv_1'])
  })

  it('serves the programmed tool list and queued call results', async () => {
    const mcp = new FakeMcpPort()
    mcp.setTools('srv_1', TOOLS)
    mcp.enqueue({ ok: true, output: { hits: 3 } })
    mcp.enqueue({ ok: false, error: { code: 'UPSTREAM_TIMEOUT', message: 'slow tool' } })
    await mcp.connect('srv_1')

    await expect(mcp.listTools('srv_1')).resolves.toEqual(TOOLS)
    await expect(mcp.callTool('srv_1', 'search', { query: 'x' })).resolves.toEqual({
      ok: true,
      output: { hits: 3 },
    })
    await expect(mcp.callTool('srv_1', 'search', { query: 'y' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'UPSTREAM_TIMEOUT' },
    })
    expect(mcp.calls).toEqual([
      { serverId: 'srv_1', tool: 'search', args: { query: 'x' } },
      { serverId: 'srv_1', tool: 'search', args: { query: 'y' } },
    ])
  })

  it('fails closed when calling a disconnected server', async () => {
    const mcp = new FakeMcpPort()
    mcp.setFallback({ ok: true, output: 'never reached' })
    await expect(mcp.callTool('srv_2', 'search', {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'MCP_NOT_CONNECTED' },
    })
    await expect(mcp.listTools('srv_2')).resolves.toEqual([])
  })

  it('readResource resolves the not-connected error (the fake models no resources)', async () => {
    const mcp = new FakeMcpPort()
    await mcp.connect('srv_1')
    await expect(mcp.readResource('srv_1', 'ui://x/wizard')).resolves.toEqual({
      ok: false,
      error: { code: 'MCP_NOT_CONNECTED', message: 'not connected' },
    })
  })
})
