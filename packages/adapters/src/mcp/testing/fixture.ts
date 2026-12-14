import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

/**
 * In-process MCP server fixtures for the R2.4 adapter tests (S-07 E1): the
 * same tool set as `testing/echo-server.mjs`, served over Streamable HTTP and
 * legacy SSE through the official SDK server transports on an ephemeral
 * `node:http` port. Tests open real client transports against these URLs.
 */

/** The fixture tool list (mirrors echo-server.mjs). */
export const ECHO_FIXTURE_TOOLS: ReadonlyArray<{
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}> = [
  {
    name: 'echo',
    description: 'Echoes the input text back',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'Text to echo' } },
      required: ['text'],
    },
  },
  {
    name: 'lookup',
    description: 'Read-only lookup (readOnlyHint)',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'slow',
    description: 'Sleeps for the given milliseconds before answering',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'number', description: 'Sleep duration' } },
      required: ['ms'],
    },
  },
]

function textResult(text: string): { content: Array<{ type: string; text: string }> } {
  return { content: [{ type: 'text', text }] }
}

/**
 * The App-binding listing fixture's tool page (S-07 R22, 〔2026-12-10〕): one
 * entry per rule case — the preferred `_meta.ui.resourceUri` key (with and
 * without a declared visibility, and with an invalid visibility item), the
 * legacy flat `_meta["ui/resourceUri"]` key, a non-`ui://` resourceUri, and
 * valid/invalid `annotations.timeoutHint` values.
 */
export const LISTING_FIXTURE_TOOLS: ReadonlyArray<{
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
  _meta?: Record<string, unknown>
}> = [
  {
    name: 'analyze',
    description: 'App-bound read-only analysis',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, timeoutHint: 300000 },
    _meta: { ui: { resourceUri: 'ui://x/wizard', visibility: ['app'] } },
  },
  {
    name: 'open',
    description: 'App-bound with the default visibility declared',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { resourceUri: 'ui://x/open', visibility: ['model', 'app'] } },
  },
  {
    name: 'bogus',
    description: 'App-bound with an invalid visibility item',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { resourceUri: 'ui://x/bogus', visibility: ['model', 'bogus'] } },
  },
  {
    name: 'legacy',
    description: 'App-bound via the legacy flat key',
    inputSchema: { type: 'object', properties: {} },
    _meta: { 'ui/resourceUri': 'ui://x/legacy' },
  },
  {
    name: 'not-ui',
    description: 'Bound to a non-ui:// resourceUri',
    inputSchema: { type: 'object', properties: {} },
    _meta: { ui: { resourceUri: 'https://example.com/page' } },
  },
  {
    name: 'negative-timeout',
    description: 'Negative timeout hint',
    inputSchema: { type: 'object', properties: {} },
    annotations: { timeoutHint: -1 },
  },
  {
    name: 'string-timeout',
    description: 'Non-numeric timeout hint',
    inputSchema: { type: 'object', properties: {} },
    annotations: { timeoutHint: 'x' },
  },
  {
    name: 'timed-only',
    description: 'Timeout hint without a readOnly hint',
    inputSchema: { type: 'object', properties: {} },
    annotations: { timeoutHint: 90000 },
  },
]

/**
 * Builds one fresh App-listing fixture server instance (per connection, which
 * the builtin hosting test relies on for a fresh `attach`): the listing tools
 * above, a `tools/call` answer with a `_meta` (the R23 passthrough source) and
 * the `ui://x/wizard` App resource.
 */
export function buildListingServer(): Server {
  const server = new Server(
    { name: 'listing-fixture', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false }, resources: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: LISTING_FIXTURE_TOOLS }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name === 'analyze') {
      return {
        content: [{ type: 'text', text: 'analyzed' }],
        _meta: { ui: { resourceUri: 'ui://x/wizard' } },
      }
    }
    return textResult('done')
  })
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri
    if (uri === 'ui://x/wizard') {
      return {
        contents: [
          {
            uri,
            mimeType: 'text/html;profile=mcp-app',
            text: '<html><body>wizard</body></html>',
          },
        ],
      }
    }
    throw new McpError(-32002, `Resource not found: ${uri}`)
  })
  return server
}

/** Builds one fresh fixture server instance (per connection). */
function buildEchoServer(): Server {
  const server = new Server(
    { name: 'echo-fixture', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ECHO_FIXTURE_TOOLS }))
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const args = request.params.arguments ?? {}
    if (name === 'slow') {
      const ms = typeof args.ms === 'number' ? args.ms : 1000
      await new Promise((resolve) => setTimeout(resolve, ms))
      return textResult(`slept ${ms}ms`)
    }
    // `lookup` answers with a `_meta` object so the R23 passthrough has a
    // real upstream to come from (the App binding meta of the MCP Apps demo).
    if (name === 'lookup') {
      return { ...textResult('looked up'), _meta: { ui: { resourceUri: 'ui://echo/panel' } } }
    }
    const text = typeof args.text === 'string' ? args.text : ''
    return textResult(text)
  })
  return server
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = ''
    request.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
    })
    request.on('end', () => resolve(raw))
    request.on('error', reject)
  })
}

export interface HttpFixture {
  /** Base URL, e.g. `http://127.0.0.1:54321/mcp`. */
  url: string
  close(): Promise<void>
}

/** Streamable HTTP fixture: stateless, one fresh transport per POST. */
export async function startStreamableHttpFixture(): Promise<HttpFixture> {
  const httpServer = createServer((request, response) => {
    void handleStreamable(request, response)
  })
  async function handleStreamable(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url ?? ''
    if (request.method !== 'POST' || !path.startsWith('/mcp')) {
      response.writeHead(405).end()
      return
    }
    const raw = await readBody(request)
    let parsed: unknown = undefined
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      response.writeHead(400).end()
      return
    }
    const mcpServer = buildEchoServer()
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    })
    response.on('close', () => {
      void transport.close()
      void mcpServer.close()
    })
    await mcpServer.connect(transport)
    await transport.handleRequest(request, response, parsed)
  }
  await new Promise((resolve) => {
    httpServer.listen({ port: 0, host: '127.0.0.1' }, () => resolve(undefined))
  })
  const address = httpServer.address()
  if (address === null || typeof address === 'string') throw new Error('fixture listen failed')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        httpServer.closeAllConnections()
        httpServer.close(() => resolve())
      }),
  }
}

/**
 * App-resource server fixture (S-07 R29): declares the `resources` capability
 * and serves the App UI resources the read-resource tests consume — the
 * `ui://x/wizard` HTML page, a page carrying a content `_meta`, and a blob
 * resource. Unknown URIs answer a JSON-RPC error, as real servers do.
 */
function buildResourceServer(): Server {
  const server = new Server(
    { name: 'resource-fixture', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false }, resources: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }))
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri
    if (uri === 'ui://x/wizard') {
      return {
        contents: [
          {
            uri,
            mimeType: 'text/html;profile=mcp-app',
            text: '<html><body>wizard</body></html>',
          },
        ],
      }
    }
    if (uri === 'ui://x/styled') {
      return {
        contents: [
          {
            uri,
            mimeType: 'text/html',
            text: '<html><body>styled</body></html>',
            _meta: { ui: { csp: { resourceDomains: ['https://unpkg.com'] } } },
          },
        ],
      }
    }
    if (uri === 'ui://x/logo') {
      return {
        contents: [{ uri, mimeType: 'image/png', blob: Buffer.from('png').toString('base64') }],
      }
    }
    throw new McpError(-32002, `Resource not found: ${uri}`)
  })
  return server
}

/**
 * Streamable HTTP fixture around {@link buildResourceServer}: stateless, one
 * fresh transport per POST, mirroring `startStreamableHttpFixture`.
 */
export async function startResourceHttpFixture(): Promise<HttpFixture> {
  const httpServer = createServer((request, response) => {
    void handleResource(request, response)
  })
  async function handleResource(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url ?? ''
    if (request.method !== 'POST' || !path.startsWith('/mcp')) {
      response.writeHead(405).end()
      return
    }
    const raw = await readBody(request)
    let parsed: unknown = undefined
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      response.writeHead(400).end()
      return
    }
    const mcpServer = buildResourceServer()
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    })
    response.on('close', () => {
      void transport.close()
      void mcpServer.close()
    })
    await mcpServer.connect(transport)
    await transport.handleRequest(request, response, parsed)
  }
  await new Promise((resolve) => {
    httpServer.listen({ port: 0, host: '127.0.0.1' }, () => resolve(undefined))
  })
  const address = httpServer.address()
  if (address === null || typeof address === 'string') throw new Error('fixture listen failed')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () =>
      new Promise<void>((resolve) => {
        httpServer.closeAllConnections()
        httpServer.close(() => resolve())
      }),
  }
}

/** Legacy SSE fixture: GET /sse opens the stream, POST /messages answers. */
export async function startSseFixture(): Promise<HttpFixture> {
  const sessions = new Map<string, { server: Server; transport: SSEServerTransport }>()
  const httpServer = createServer((request, response) => {
    void handleSse(request, response)
  })
  async function handleSse(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url ?? ''
    if (request.method === 'GET' && path.startsWith('/sse')) {
      const server = buildEchoServer()
      const transport = new SSEServerTransport('/messages', response)
      sessions.set(transport.sessionId, { server, transport })
      response.on('close', () => {
        sessions.delete(transport.sessionId)
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      return
    }
    if (request.method === 'POST' && path.startsWith('/messages')) {
      const sessionId = new URL(path, 'http://localhost').searchParams.get('sessionId') ?? ''
      const session = sessions.get(sessionId)
      if (session === undefined) {
        response.writeHead(404).end()
        return
      }
      await session.transport.handlePostMessage(request, response)
      return
    }
    response.writeHead(405).end()
  }
    await new Promise((resolve) => {
      httpServer.listen({ port: 0, host: '127.0.0.1' }, () => resolve(undefined))
    })
    const address = httpServer.address()
    if (address === null || typeof address === 'string') throw new Error('fixture listen failed')
    return {
      url: `http://127.0.0.1:${address.port}/sse`,
      close: () =>
        new Promise<void>((resolve) => {
          for (const session of sessions.values()) {
            void session.transport.close()
            void session.server.close()
          }
          sessions.clear()
          httpServer.closeAllConnections()
          httpServer.close(() => resolve())
        }),
    }
}

/**
 * Streamable HTTP fixture whose initialize answer is rewritten to
 * `answerVersion` and which records the `mcp-protocol-version` header of every
 * POST, so the negotiated-version hand-off (client `setProtocolVersion` →
 * request header, S-07 R4 as revised 〔2026-12-10〕) is observable end-to-end.
 * Stateless like {@link startStreamableHttpFixture}.
 */
export async function startVersionedHttpFixture(
  answerVersion: string,
): Promise<HttpFixture & { protocolHeaders(): string[] }> {
  const protocolHeaders: string[] = []
  const httpServer = createServer((request, response) => {
    void handleVersioned(request, response)
  })
  async function handleVersioned(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url ?? ''
    if (request.method !== 'POST' || !path.startsWith('/mcp')) {
      response.writeHead(405).end()
      return
    }
    const header = request.headers['mcp-protocol-version']
    if (typeof header === 'string') protocolHeaders.push(header)
    else if (Array.isArray(header)) protocolHeaders.push(...header)
    const raw = await readBody(request)
    let parsed: unknown = undefined
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      response.writeHead(400).end()
      return
    }
    const mcpServer = buildEchoServer()
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    })
    response.on('close', () => {
      void transport.close()
      void mcpServer.close()
    })
    // Rewrite every result carrying a protocolVersion so the initialize
    // answer names `answerVersion` (the SDK would echo the request's).
    const rawSend = transport.send.bind(transport)
    transport.send = async (message, options) => {
      const mutated = JSON.parse(JSON.stringify(message)) as Record<string, unknown>
      if (
        mutated !== null &&
        typeof mutated === 'object' &&
        'result' in mutated &&
        typeof mutated.result === 'object' &&
        mutated.result !== null
      ) {
        ;(mutated.result as Record<string, unknown>).protocolVersion = answerVersion
      }
      await rawSend(mutated as never, options)
    }
    await mcpServer.connect(transport)
    await transport.handleRequest(request, response, parsed)
  }
  await new Promise((resolve) => {
    httpServer.listen({ port: 0, host: '127.0.0.1' }, () => resolve(undefined))
  })
  const address = httpServer.address()
  if (address === null || typeof address === 'string') throw new Error('fixture listen failed')
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    protocolHeaders: () => [...protocolHeaders],
    close: () =>
      new Promise<void>((resolve) => {
        httpServer.closeAllConnections()
        httpServer.close(() => resolve())
      }),
  }
}
