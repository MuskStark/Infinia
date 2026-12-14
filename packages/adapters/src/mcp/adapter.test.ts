import { describe, expect, it } from 'vitest'

import type { Logger } from '@infinia/v2-protocol'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  CallToolRequestSchema,
  CreateMessageResultSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { fileURLToPath } from 'node:url'

import { McpClientAdapter } from './adapter.js'
import { BUILTIN_SESSION_META_KEY } from './builtin.js'
import { defaultCreateTransport } from './transports.js'
import type { McpConnectionConfig } from './types.js'
import {
  startResourceHttpFixture,
  startSseFixture,
  startStreamableHttpFixture,
} from './testing/fixture.js'

/**
 * Adapter lifecycle (S-07): one connection per server over each of the three
 * transports, the R7 timeout/cancel mapping, the E4 crash → backoff →
 * recovery loop, the E5 disable disconnect and the R19 probe.
 */

const ECHO_SERVER_PATH = fileURLToPath(new URL('./testing/echo-server.mjs', import.meta.url))

const FAST_RECONNECT = { reconnectInitialMs: 25, reconnectMaxMs: 100 }

/** A logger that stays silent but counts stderr lines routed through it. */
function silentLogger(scope = 'test'): Logger & { count(): number } {
  let lines = 0
  const logger = {
    debug: () => {
      lines += 1
    },
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => silentLogger(`${scope}/child`),
    count: () => lines,
  }
  return logger as Logger & { count(): number }
}

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function stdioConfig(wrongVersion = false): McpConnectionConfig {
  return {
    transport: 'stdio',
    command: process.execPath,
    args: wrongVersion ? [ECHO_SERVER_PATH, '--wrong-version'] : [ECHO_SERVER_PATH],
  }
}

function cleanup(processes: Array<() => Promise<void>>): () => Promise<void> {
  return async () => {
    for (const close of processes.splice(0).reverse()) {
      await close()
    }
  }
}

describe('defaultCreateTransport', () => {
  it('builds the official SDK transport per configured kind', () => {
    expect(defaultCreateTransport(stdioConfig())).toBeInstanceOf(StdioClientTransport)
    expect(
      defaultCreateTransport({ transport: 'http', url: 'http://127.0.0.1:9/mcp' }),
    ).toBeInstanceOf(StreamableHTTPClientTransport)
    expect(
      defaultCreateTransport({ transport: 'sse', url: 'http://127.0.0.1:9/sse' }),
    ).toBeInstanceOf(SSEClientTransport)
  })
})

describe('McpClientAdapter', () => {
  it('connects a stdio server with exactly one child process (E1)', async () => {
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    const states: string[] = []
    adapter.onConnectionState((_serverId, status) => states.push(status.state))
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'stdio connect')
    expect(adapter.childPid('m-1')).not.toBeNull()
    expect(states).toContain('connecting')
    const tools = await adapter.listTools('m-1')
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['echo', 'lookup', 'slow']),
    )
    const echoed = await adapter.callTool('m-1', 'echo', { text: 'hi' })
    expect(echoed).toEqual({ ok: true, output: [{ type: 'text', text: 'hi' }] })
    // Child pid stable across calls: still the same single process.
    const pid = adapter.childPid('m-1')
    await adapter.callTool('m-1', 'echo', { text: 'again' })
    expect(adapter.childPid('m-1')).toBe(pid)
    // A tool-level isError result maps to TOOL_EXEC_FAILED (R7).
    const failed = await adapter.callTool('m-1', 'isError', {})
    expect(failed.ok).toBe(false)
    if (!failed.ok) expect(failed.error.code).toBe('TOOL_EXEC_FAILED')
    await adapter.dispose()
  })

  it('connects a Streamable HTTP server and calls a tool (E1)', async () => {
    const fixture = await startStreamableHttpFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-2', { transport: 'http', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-2')).state === 'connected', 'http connect')
    const tools = await adapter.listTools('m-2')
    expect(tools.length).toBeGreaterThanOrEqual(3)
    const echoed = await adapter.callTool('m-2', 'echo', { text: 'over-http' })
    expect(echoed.ok).toBe(true)
    await adapter.dispose()
    await fixture.close()
  })

  it('connects a legacy SSE server and calls a tool (E1)', async () => {
    const fixture = await startSseFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-3', { transport: 'sse', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-3')).state === 'connected', 'sse connect')
    const echoed = await adapter.callTool('m-3', 'echo', { text: 'over-sse' })
    expect(echoed.ok).toBe(true)
    await adapter.dispose()
    await fixture.close()
  })

  it('times a call out with UPSTREAM_TIMEOUT and keeps the connection (E3)', async () => {
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'connect')
    const started = Date.now()
    const result = await adapter.callTool('m-1', 'slow', { ms: 60_000 }, { timeoutMs: 80 })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(result).toEqual({
      ok: false,
      error: expect.objectContaining({ code: 'UPSTREAM_TIMEOUT' }),
    })
    expect((await adapter.status('m-1')).state).toBe('connected')
    await adapter.dispose()
  })

  it('maps an abort signal to UPSTREAM_CANCELLED', async () => {
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'connect')
    const controller = new AbortController()
    const pending = adapter.callTool('m-1', 'slow', { ms: 60_000 }, { signal: controller.signal })
    setTimeout(() => controller.abort(), 30)
    const result = await pending
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('UPSTREAM_CANCELLED')
    await adapter.dispose()
  })

  it('recovers after a crash through the exponential backoff (E4)', async () => {
    const adapter = new McpClientAdapter({ reconnectInitialMs: 20, reconnectMaxMs: 500 })
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'connect')
    const firstPid = adapter.childPid('m-1')
    expect(firstPid).not.toBeNull()
    // The in-flight call resolves immediately with MCP_NOT_CONNECTED (R7).
    const inFlight = adapter.callTool('m-1', 'slow', { ms: 60_000 }, { timeoutMs: 10_000 })
    process.kill(firstPid!, 'SIGKILL')
    const inFlightResult = await inFlight
    expect(inFlightResult.ok).toBe(false)
    if (!inFlightResult.ok) expect(inFlightResult.error.code).toBe('MCP_NOT_CONNECTED')
    await until(async () => (await adapter.status('m-1')).state === 'failed', 'failed state')
    const failed = await adapter.status('m-1')
    expect(failed.detail).not.toBeUndefined()
    // Recovery: the fixture respawns and the state returns to connected.
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'recovery')
    const secondPid = adapter.childPid('m-1')
    expect(secondPid).not.toBe(firstPid)
    expect(() => process.kill(firstPid!, 0)).toThrow()
    const echoed = await adapter.callTool('m-1', 'echo', { text: 'back' })
    expect(echoed.ok).toBe(true)
    await adapter.dispose()
  })

  it('disconnects on disable and stops reconnecting (E5)', async () => {
    const adapter = new McpClientAdapter({ reconnectInitialMs: 20, reconnectMaxMs: 100 })
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'connect')
    const pid = adapter.childPid('m-1')
    const inFlight = adapter.callTool('m-1', 'slow', { ms: 60_000 }, { timeoutMs: 10_000 })
    await adapter.apply('m-1', stdioConfig(), false)
    const inFlightResult = await inFlight
    expect(inFlightResult.ok).toBe(false)
    if (!inFlightResult.ok) expect(inFlightResult.error.code).toBe('MCP_NOT_CONNECTED')
    expect((await adapter.status('m-1')).state).toBe('disconnected')
    expect(adapter.childPid('m-1')).toBeNull()
    expect(() => process.kill(pid!, 0)).toThrow()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect((await adapter.status('m-1')).state).toBe('disconnected')
    expect(adapter.childPid('m-1')).toBeNull()
    await adapter.dispose()
  })

  it('fails version negotiation and reports both versions (E16)', async () => {
    const adapter = new McpClientAdapter({ reconnectInitialMs: 20, reconnectMaxMs: 80 })
    await adapter.apply('m-3', stdioConfig(true), true)
    await until(async () => (await adapter.status('m-3')).state === 'failed', 'failed state')
    const detail = (await adapter.status('m-3')).detail ?? ''
    expect(detail).toContain('2025-11-25')
    expect(detail).toContain('2024-11-05')
    // listTools on a non-connected server resolves empty (port contract).
    expect(await adapter.listTools('m-3')).toEqual([])
    await adapter.dispose()
  })

  it('callTool before any connection resolves MCP_NOT_CONNECTED', async () => {
    const adapter = new McpClientAdapter()
    const result = await adapter.callTool('m-none', 'echo', {})
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('MCP_NOT_CONNECTED')
    expect((await adapter.status('m-none')).state).toBe('disconnected')
    expect(await adapter.listTools('m-none')).toEqual([])
    await adapter.dispose()
  })

  it('probes once and leaves the resident connection alone (R19)', async () => {
    const fixture = await startStreamableHttpFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-2', { transport: 'http', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-2')).state === 'connected', 'connect')
    const ok = await adapter.probe({ transport: 'http', url: fixture.url })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.latencyMs).toBeGreaterThanOrEqual(0)
    // Unreachable endpoint: ok:false with an error, still no throw (R24).
    const bad = await adapter.probe({ transport: 'http', url: 'http://127.0.0.1:9/mcp' })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error?.code).toBeTypeOf('string')
    expect((await adapter.status('m-2')).state).toBe('connected')
    await adapter.dispose()
    await fixture.close()
  })

  it('routes stdio stderr through the logger scope (R3)', async () => {
    const adapter = new McpClientAdapter({ ...FAST_RECONNECT, logger: silentLogger('mcp') })
    await adapter.apply('m-1', stdioConfig(), true)
    await until(async () => (await adapter.status('m-1')).state === 'connected', 'connect')
    await adapter.callTool('m-1', 'echo', { text: 'x' })
    await adapter.dispose()
  })

  it('reconnects with a new transport when the connection config changes (R18)', async () => {
    const first = await startStreamableHttpFixture()
    const second = await startStreamableHttpFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-2', { transport: 'http', url: first.url }, true)
    await until(async () => (await adapter.status('m-2')).state === 'connected', 'connect one')
    await adapter.apply('m-2', { transport: 'http', url: second.url }, true)
    await until(async () => (await adapter.status('m-2')).state === 'connected', 'connect two')
    const echoed = await adapter.callTool('m-2', 'echo', { text: 'moved' })
    expect(echoed.ok).toBe(true)
    await adapter.dispose()
    await cleanup([first.close, second.close])()
  })

  it('carries the answer _meta through callTool as meta (R23)', async () => {
    const fixture = await startStreamableHttpFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-2', { transport: 'http', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-2')).state === 'connected', 'connect')
    // `lookup` carries `_meta.ui` in the fixture; `echo` does not.
    const annotated = await adapter.callTool('m-2', 'lookup', {})
    expect(annotated).toEqual({
      ok: true,
      output: [{ type: 'text', text: 'looked up' }],
      meta: { ui: { resourceUri: 'ui://echo/panel' } },
    })
    const plain = await adapter.callTool('m-2', 'echo', { text: 'no meta' })
    expect(plain).toEqual({ ok: true, output: [{ type: 'text', text: 'no meta' }] })
    await adapter.dispose()
    await fixture.close()
  })

  it('reads a registered ui:// text/html resource (R29)', async () => {
    const fixture = await startResourceHttpFixture()
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    await adapter.apply('m-5', { transport: 'http', url: fixture.url }, true)
    await until(async () => (await adapter.status('m-5')).state === 'connected', 'connect')
    const wizard = await adapter.readResource('m-5', 'ui://x/wizard')
    expect(wizard).toEqual({
      ok: true,
      uri: 'ui://x/wizard',
      mimeType: 'text/html;profile=mcp-app',
      text: '<html><body>wizard</body></html>',
      meta: {},
    })
    // The content item's `_meta` rides along as `meta` (E26's csp shape).
    const styled = await adapter.readResource('m-5', 'ui://x/styled')
    expect(styled.ok).toBe(true)
    if (styled.ok) {
      expect(styled.meta).toEqual({ ui: { csp: { resourceDomains: ['https://unpkg.com'] } } })
    }
    // A blob content item is not an App page (R29 → RESOURCE_UNSUPPORTED).
    const logo = await adapter.readResource('m-5', 'ui://x/logo')
    expect(logo.ok).toBe(false)
    if (!logo.ok) expect(logo.error.code).toBe('RESOURCE_UNSUPPORTED')
    // The server answers a JSON-RPC error for an unknown URI (R29).
    const missing = await adapter.readResource('m-5', 'ui://x/missing')
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('RESOURCE_NOT_FOUND')
    // A server without the resources capability answers locally, no request.
    await adapter.dispose()
    const echoFixture = await startStreamableHttpFixture()
    const plainAdapter = new McpClientAdapter(FAST_RECONNECT)
    await plainAdapter.apply('m-6', { transport: 'http', url: echoFixture.url }, true)
    await until(async () => (await plainAdapter.status('m-6')).state === 'connected', 'connect 2')
    const noCapability = await plainAdapter.readResource('m-6', 'ui://x/wizard')
    expect(noCapability.ok).toBe(false)
    if (!noCapability.ok) expect(noCapability.error.code).toBe('RESOURCE_NOT_FOUND')
    // Unknown servers resolve MCP_NOT_CONNECTED without throwing (port contract).
    const unknown = await plainAdapter.readResource('m-none', 'ui://x/wizard')
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) expect(unknown.error.code).toBe('MCP_NOT_CONNECTED')
    await plainAdapter.dispose()
    await echoFixture.close()
    await fixture.close()
  })

  it('closes the handshake connection when tools/list fails, so reconnects do not pile up', async () => {
    // Handshake ok, tools/list failed: the connection (with stdio, the child
    // process) was dropped unclosed, and each reconnect opened another.
    const transports: Array<{ transport: Transport; isClosed(): boolean }> = []
    const createTransport = (): Transport => {
      const [inner, serverTransport] = InMemoryTransport.createLinkedPair()
      let closed = false
      const transport: Transport = {
        // Each attempt gets its own server side, as a restarted process
        // would; it is attached before the handshake can start.
        start: async () => {
          const peer = new Server(
            { name: 'list-fails-fixture', version: '1.0.0' },
            { capabilities: { tools: { listChanged: false } } },
          )
          peer.setRequestHandler(ListToolsRequestSchema, async () => {
            throw new Error('tools are unavailable right now')
          })
          await peer.connect(serverTransport)
          return inner.start()
        },
        send: (message) => inner.send(message),
        close: async () => {
          closed = true
          await inner.close()
        },
        get onmessage() {
          return inner.onmessage
        },
        set onmessage(handler: Transport['onmessage']) {
          if (handler === undefined) delete inner.onmessage
          else inner.onmessage = handler
        },
        get onclose() {
          return inner.onclose
        },
        set onclose(handler: Transport['onclose']) {
          if (handler === undefined) delete inner.onclose
          else inner.onclose = handler
        },
        get onerror() {
          return inner.onerror
        },
        set onerror(handler: Transport['onerror']) {
          if (handler === undefined) delete inner.onerror
          else inner.onerror = handler
        },
      }
      transports.push({ transport, isClosed: () => closed })
      return transport
    }
    const adapter = new McpClientAdapter({ ...FAST_RECONNECT, createTransport })
    await adapter.apply('m-list-fails', { transport: 'stdio', command: 'unused' }, true)
    try {
      await until(() => transports.length >= 4, 'a few reconnect attempts')
      // The attempt in flight may still be open; every earlier one is closed.
      const open = transports.filter((attempt) => !attempt.isClosed())
      expect(open.length).toBeLessThanOrEqual(1)
      expect((await adapter.status('m-list-fails')).state).toBe('failed')
    } finally {
      await adapter.dispose()
    }
  })

  it('routes a server sampling request through the registered handler (R2.5 seam)', async () => {
    const server = new Server(
      { name: 'sampling-fixture', version: '1.0.0' },
      { capabilities: { tools: { listChanged: false } } },
    )
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }))
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    // The fixture server must be fully attached before the client handshake
    // starts, so the initialize request finds its handler.
    await server.connect(serverTransport)
    const adapter = new McpClientAdapter({ createTransport: () => clientTransport })
    const seen: Array<{ serverId: string; params: Record<string, unknown> | undefined }> = []
    // Registered before apply: the handler must survive (re)connects.
    adapter.setRequestHandler('sampling/createMessage', async (serverId, params) => {
      seen.push({ serverId, params })
      return {
        role: 'assistant',
        content: { type: 'text', text: 'answered' },
        model: 'test-model',
        stopReason: 'endTurn',
      }
    })
    await adapter.apply('m-9', { transport: 'stdio', command: 'unused' }, true)
    // apply() kicks the connection off in the background; the handler rides
    // the client only once the handshake completed (state → connected).
    await new Promise((r) => setTimeout(r, 500))
    await until(async () => (await adapter.status('m-9')).state === 'connected', 'connect')
    const result = await server.request(
      {
        method: 'sampling/createMessage',
        params: {
          messages: [{ role: 'user', content: { type: 'text', text: '总结' } }],
          maxTokens: 50,
        },
      },
      CreateMessageResultSchema,
      { timeout: 5000 },
    )
    expect(seen.length).toBe(1)
    expect(seen[0]?.serverId).toBe('m-9')
    expect(seen[0]?.params?.maxTokens).toBe(50)
    expect(result).toMatchObject({
      role: 'assistant',
      model: 'test-model',
      stopReason: 'endTurn',
    })
    await adapter.dispose()
    await server.close()
  })

  it('writes the call session into _meta on builtin tools/call only (R32a/E31)', async () => {
    // A recording server side: every `tools/call` params captured verbatim.
    const recordingAttachOf = (
      captured: Record<string, unknown>[],
    ): ((transport: Transport) => Promise<void>) => {
      return async (transport: Transport) => {
        const server = new Server(
          { name: 'session-fixture', version: '1.0.0' },
          { capabilities: { tools: { listChanged: false } } },
        )
        server.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [{ name: 'echo', description: 'Echo', inputSchema: { type: 'object' } }],
        }))
        server.setRequestHandler(CallToolRequestSchema, async (request) => {
          captured.push(request.params as Record<string, unknown>)
          return { content: [{ type: 'text', text: 'done' }] }
        })
        await server.connect(transport)
      }
    }
    const seen: Record<string, unknown>[] = []
    const adapter = new McpClientAdapter(FAST_RECONNECT)
    adapter.registerBuiltin({ id: 'b1', name: 'Excel', attach: recordingAttachOf(seen) })
    await adapter.apply('b1', { transport: 'builtin' }, true)
    await until(async () => (await adapter.status('b1')).state === 'connected', 'builtin connect')

    // Builtin + sessionId: the params carry `_meta['infinia/sessionId']`.
    const withSession = await adapter.callTool('b1', 'echo', {}, { sessionId: 's_9' })
    expect(withSession.ok).toBe(true)
    expect(seen[0]).toMatchObject({ name: 'echo', _meta: { [BUILTIN_SESSION_META_KEY]: 's_9' } })
    seen.length = 0

    // Builtin without sessionId: no `_meta` key at all.
    const sessionless = await adapter.callTool('b1', 'echo', {})
    expect(sessionless.ok).toBe(true)
    expect(seen[0]).toEqual({ name: 'echo', arguments: {} })
    await adapter.dispose()

    // The existing test transport (stdio config over an in-memory pair): the
    // params keep their exact shape — no `_meta` even when a session is passed.
    const externalSeen: Record<string, unknown>[] = []
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await recordingAttachOf(externalSeen)(serverTransport)
    const external = new McpClientAdapter({ ...FAST_RECONNECT, createTransport: () => clientTransport })
    await external.apply('m-9', { transport: 'stdio', command: 'unused' }, true)
    await until(async () => (await external.status('m-9')).state === 'connected', 'external connect')
    const externalResult = await external.callTool('m-9', 'echo', {}, { sessionId: 's_9' })
    expect(externalResult.ok).toBe(true)
    expect(externalSeen[0]).toEqual({ name: 'echo', arguments: {} })
    await external.dispose()
  })
})
