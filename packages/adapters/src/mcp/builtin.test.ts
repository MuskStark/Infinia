import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'

import { McpClientAdapter } from './adapter.js'
import { buildListingServer, startVersionedHttpFixture } from './testing/fixture.js'

/**
 * The adapter-side additions of 〔2026-12-10〕 (S-07 R22/R31/R33; R4 as
 * revised): the App bindings and timeout hint carried into `tools/list`
 * listings (E17), built-in servers hosted in-process over in-memory pairs
 * driven through the exact external-server lifecycle (E25's connection half)
 * and the negotiated `Mcp-Protocol-Version` header on later HTTP requests.
 */

const FAST_RECONNECT = { reconnectInitialMs: 25, reconnectMaxMs: 100 }

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('McpToolListing extras (E17/R22/R33)', () => {
  it('carries App bindings and the timeout hint into tool listings (E17/R22)', async () => {
    const server = buildListingServer()
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const adapter = new McpClientAdapter({ createTransport: () => clientTransport })
    await adapter.apply('m-list', { transport: 'stdio', command: 'unused' }, true)
    await until(async () => (await adapter.status('m-list')).state === 'connected', 'listing connect')
    const tools = await adapter.listTools('m-list')
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    // Preferred `_meta.ui.resourceUri` with an all-valid visibility (E17 shape).
    const analyze = byName.get('analyze')
    expect(analyze?.ui).toEqual({ resourceUri: 'ui://x/wizard', visibility: ['app'] })
    expect(analyze?.annotations).toEqual({ readOnlyHint: true, timeoutHint: 300_000 })
    // Both audiences declared explicitly ride as-is.
    const open = byName.get('open')
    expect(open?.ui).toEqual({ resourceUri: 'ui://x/open', visibility: ['model', 'app'] })
    // Any item outside 'model'/'app' drops the visibility, keeps the binding.
    const bogus = byName.get('bogus')
    expect(bogus?.ui).toEqual({ resourceUri: 'ui://x/bogus' })
    // The legacy flat `_meta["ui/resourceUri"]` key binds too (R22).
    const legacy = byName.get('legacy')
    expect(legacy?.ui).toEqual({ resourceUri: 'ui://x/legacy' })
    // A present but non-ui:// resourceUri means unbound, not an error (R22).
    const notUi = byName.get('not-ui')
    expect(notUi?.ui).toBeUndefined()
    // Only positive finite timeout hints travel (R33).
    const negative = byName.get('negative-timeout')
    expect(negative?.annotations).toBeUndefined()
    const stringy = byName.get('string-timeout')
    expect(stringy?.annotations).toBeUndefined()
    const timed = byName.get('timed-only')
    expect(timed?.annotations).toEqual({ timeoutHint: 90_000 })
    await adapter.dispose()
    await server.close()
  })
})

describe('built-in server hosting (R31/E25 connection half)', () => {
  it('hosts a registered built-in server over an in-memory pair', async () => {
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    let attachCalls = 0
    adapter.registerBuiltin({
      id: 'b1',
      name: 'Built-in listing fixture',
      attach: async (transport) => {
        attachCalls += 1
        const server = buildListingServer()
        await server.connect(transport)
      },
    })
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b1')).state === 'connected', 'builtin connect')
    expect(attachCalls).toBe(1)
    const tools = await adapter.listTools('b1')
    const analyze = tools.find((tool) => tool.name === 'analyze')
    expect(analyze?.ui).toEqual({ resourceUri: 'ui://x/wizard', visibility: ['app'] })
    const called = await adapter.callTool('b1', 'analyze', {})
    expect(called).toEqual({
      ok: true,
      output: [{ type: 'text', text: 'analyzed' }],
      meta: { ui: { resourceUri: 'ui://x/wizard' } },
    })
    const wizard = await adapter.readResource('b1', 'ui://x/wizard')
    expect(wizard).toEqual({
      ok: true,
      uri: 'ui://x/wizard',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><body>wizard</body></html>',
      meta: {},
    })
    // Disabling disconnects the builtin exactly like an external server (R31).
    await adapter.apply('b1', { transport: 'builtin' }, false)
    expect((await adapter.status('b1')).state).toBe('disconnected')
    expect(await adapter.listTools('b1')).toEqual([])
    // Re-enabling builds a NEW pair, so attach ran a second time (R31).
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b1')).state === 'connected', 'builtin re-enable')
    expect(attachCalls).toBe(2)
    await adapter.dispose()
  })

  it('keeps a builtin definition across forget and drops it on unregisterBuiltin', async () => {
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    let attachCalls = 0
    adapter.registerBuiltin({
      id: 'b1',
      name: 'Built-in listing fixture',
      attach: async (transport) => {
        attachCalls += 1
        const server = buildListingServer()
        await server.connect(transport)
      },
    })
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b1')).state === 'connected', 'builtin connect')
    await adapter.forget('b1')
    expect((await adapter.status('b1')).state).toBe('disconnected')
    // forget keeps the definition: a later apply builds a fresh pair (R31).
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b1')).state === 'connected', 'builtin re-apply')
    expect(attachCalls).toBe(2)
    // unregisterBuiltin forgets the connection and drops the definition.
    await adapter.unregisterBuiltin('b1')
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(
      async () => (await adapter.status('b1')).state === 'failed',
      'builtin failed after unregister',
    )
    const detail = (await adapter.status('b1')).detail ?? ''
    expect(detail).toContain('b1')
    expect(detail).toContain('no built-in MCP server')
    await adapter.dispose()
  })

  it('fails a builtin apply with no registered definition, in English', async () => {
    const adapter = new McpClientAdapter({ reconnectInitialMs: 20, reconnectMaxMs: 80 })
    await adapter.apply('b-none', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b-none')).state === 'failed', 'failed state')
    const detail = (await adapter.status('b-none')).detail ?? ''
    expect(detail).toContain("id 'b-none'")
    expect(detail).toContain('no built-in MCP server')
    expect(await adapter.listTools('b-none')).toEqual([])
    await adapter.dispose()
  })

  it('answers the builtin probe locally without opening a connection', async () => {
    const adapter = new McpClientAdapter()
    const probed = await adapter.probe({ transport: 'builtin' })
    expect(probed).toEqual({ ok: true, latencyMs: 0 })
    await adapter.dispose()
  })
})

describe('negotiated-version header (R4)', () => {
  it('sends the negotiated Mcp-Protocol-Version on later HTTP requests', async () => {
    const fixture = await startVersionedHttpFixture('2025-11-25')
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-http', { transport: 'http', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-http')).state === 'connected', 'versioned http connect')
    const echoed = await adapter.callTool('m-http', 'echo', { text: 'versioned' })
    expect(echoed.ok).toBe(true)
    const headers = fixture.protocolHeaders()
    expect(headers).toContain('2025-11-25')
    expect(headers).not.toContain('2025-06-18')
    await adapter.dispose()
    await fixture.close()
  })
})
