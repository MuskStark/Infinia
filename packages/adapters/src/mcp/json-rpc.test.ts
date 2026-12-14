import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  JSONRPCMessageSchema,
  PingRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'

import {
  JsonRpcClient,
  McpCancelledError,
  McpClosedError,
  McpHandlerError,
  McpRequestTimeoutError,
  McpRpcError,
  McpVersionMismatchError,
  MCP_PROTOCOL_VERSION,
} from './json-rpc.js'

/**
 * The thin JSON-RPC seam over official SDK transports (S-07 R6/R21, R1/R6 as
 * revised 〔2026-12-10〕): the initialize handshake offers protocolVersion
 * 2025-11-25, accepts 2025-06-18 as well, declares the MCP Apps extension and
 * remembers the negotiated version; responses multiplex by id, deadlines and
 * aborts resolve into typed errors, unknown server requests answer -32601 and
 * a closed transport rejects everything pending.
 */

const CLIENT_VERSION = 'test'

interface HandshakeResult {
  client: JsonRpcClient
  server: Server
  clientTransport: InMemoryTransport
  serverTransport: InMemoryTransport
  /** JSON-RPC messages the fixture server received, in order. */
  received: unknown[]
}

/** Client + SDK Server linked over in-memory transports; records intake. */
async function handshake(): Promise<HandshakeResult> {
  const server = new Server(
    { name: 'fixture', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } } },
  )
  const transports = InMemoryTransport.createLinkedPair()
  const received: unknown[] = []
  const clientTransport = transports[0]!
  const serverTransport = transports[1]!
  const rawClientSend = clientTransport.send.bind(clientTransport)
  clientTransport.send = async (message) => {
    const parsed = JSONRPCMessageSchema.safeParse(message)
    if (parsed.success) received.push(parsed.data)
    await rawClientSend(message)
  }
  const serverReady = server.connect(serverTransport)
  const client = await JsonRpcClient.connect(clientTransport, {
    timeoutMs: 2000,
    clientVersion: CLIENT_VERSION,
  })
  await serverReady
  return { client, server, clientTransport, serverTransport, received }
}

describe('JsonRpcClient.connect', () => {
  it('pins protocolVersion 2025-11-25 and declares sampling/elicitation plus the Apps extension (R1/R6)', async () => {
    const { client, server, received } = await handshake()
    const initialize = received.find(
      (message) =>
        typeof message === 'object' &&
        message !== null &&
        'method' in message &&
        (message as { method?: string }).method === 'initialize',
    ) as { params: { protocolVersion: string; capabilities: Record<string, unknown>; clientInfo: { name: string } } } | undefined
    expect(initialize?.params.protocolVersion).toBe(MCP_PROTOCOL_VERSION)
    expect(initialize?.params.capabilities).toEqual({
      sampling: {},
      elicitation: {},
      extensions: {
        'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
      },
    })
    expect(initialize?.params.clientInfo.name).toBe('infinia')
    // The SDK fixture echoes the offered (supported) version.
    expect(client.protocolVersion).toBe('2025-11-25')
    expect(
      received.some(
        (message) =>
          typeof message === 'object' &&
          message !== null &&
          'method' in message &&
          (message as { method?: string }).method === 'notifications/initialized',
      ),
    ).toBe(true)
    await client.close()
    await server.close()
  })

  it('accepts a 2025-06-18 answer, remembers it and forwards it to the transport (R6)', async () => {
    const server = new Server(
      { name: 'older-fixture', version: '1.0.0' },
      { capabilities: {} },
    )
    const transports = InMemoryTransport.createLinkedPair()
    const rawSend = transports[1]!.send.bind(transports[1]!)
    transports[1]!.send = async (message) => {
      const mutated = JSON.parse(JSON.stringify(message)) as Record<string, unknown>
      if (mutated !== null && typeof mutated === 'object' && 'result' in mutated && typeof mutated.result === 'object' && mutated.result !== null) {
        ;(mutated.result as Record<string, unknown>).protocolVersion = '2025-06-18'
      }
      await rawSend(mutated as never)
    }
    const negotiated: string[] = []
    // InMemoryTransport has no setProtocolVersion; hang a recording one on it
    // so the hand-off the Streamable HTTP transport relies on is observable.
    const clientTransport = transports[0] as InMemoryTransport & {
      setProtocolVersion?: (version: string) => void
    }
    clientTransport.setProtocolVersion = (version) => {
      negotiated.push(version)
    }
    const serverReady = server.connect(transports[1]!)
    const client = await JsonRpcClient.connect(clientTransport, {
      timeoutMs: 2000,
      clientVersion: CLIENT_VERSION,
    })
    await serverReady
    expect(client.protocolVersion).toBe('2025-06-18')
    expect(negotiated).toEqual(['2025-06-18'])
    await client.close()
    await server.close()
  })

  it('rejects with McpVersionMismatchError naming both versions (R6)', async () => {
    const server = new Server(
      { name: 'old-fixture', version: '1.0.0' },
      { capabilities: {} },
    )
    const transports = InMemoryTransport.createLinkedPair()
    const rawSend = transports[1]!.send.bind(transports[1]!)
    transports[1]!.send = async (message) => {
      const mutated = JSON.parse(JSON.stringify(message)) as Record<string, unknown>
      if (mutated !== null && typeof mutated === 'object' && 'result' in mutated && typeof mutated.result === 'object' && mutated.result !== null) {
        ;(mutated.result as Record<string, unknown>).protocolVersion = '2024-11-05'
      }
      await rawSend(mutated as never)
    }
    const serverReady = server.connect(transports[1]!)
    const failure = await JsonRpcClient.connect(transports[0]!, {
      timeoutMs: 1000,
      clientVersion: CLIENT_VERSION,
    }).then(
      () => null,
      (error: unknown) => error,
    )
    await serverReady.catch(() => {})
    expect(failure).toBeInstanceOf(McpVersionMismatchError)
    expect((failure as Error).message).toContain('2025-11-25')
    expect((failure as Error).message).toContain('2024-11-05')
    await server.close()
  })

  it('rejects with a timeout when the server never answers', async () => {
    const transports = InMemoryTransport.createLinkedPair()
    transports[1]!.send = async () => {} // swallow everything: no responses
    await expect(
      JsonRpcClient.connect(transports[0]!, { timeoutMs: 30, clientVersion: CLIENT_VERSION }),
    ).rejects.toThrow(McpRequestTimeoutError)
  })
})

describe('JsonRpcClient.request', () => {
  it('multiplexes by id and maps JSON-RPC error results to McpRpcError', async () => {
    const { client, server } = await handshake()
    await expect(client.request('ping', {}, { timeoutMs: 1000 })).resolves.toBeTypeOf('object')
    // The server does not implement prompts/list → protocol-level error.
    await expect(client.request('prompts/list', {}, { timeoutMs: 1000 })).rejects.toThrow(
      McpRpcError,
    )
    await client.close()
    await server.close()
  })

  it('maps deadlines and aborts to typed errors without killing the connection', async () => {
    const { client, server } = await handshake()
    server.setRequestHandler(PingRequestSchema, async (_request, extra) => {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 2000)
        extra.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(new Error('aborted'))
        })
      })
      return {}
    })
    await expect(client.request('ping', {}, { timeoutMs: 30 })).rejects.toThrow(
      McpRequestTimeoutError,
    )
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 10)
    await expect(
      client.request('ping', {}, { timeoutMs: 5000, signal: controller.signal }),
    ).rejects.toThrow(McpCancelledError)
    await client.close()
    await server.close()
  })

  it('rejects pending calls with McpClosedError when the transport closes', async () => {
    const { client, server, serverTransport } = await handshake()
    server.setRequestHandler(PingRequestSchema, async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      return {}
    })
    const pending = client.request('ping', {}, { timeoutMs: 5000 })
    void serverTransport.close()
    await expect(pending).rejects.toThrow(McpClosedError)
    await client.close()
    await server.close()
  })

  it('answers unknown server requests with JSON-RPC -32601 (R21)', async () => {
    const { client, server, clientTransport } = await handshake()
    const replies: unknown[] = []
    const rawSend = clientTransport.send.bind(clientTransport)
    clientTransport.send = async (message) => {
      replies.push(message)
      await rawSend(message)
    }
    // Feed a server-initiated request straight into the client handler (the
    // linked SDK Server would answer -32601 itself for unhandled methods).
    clientTransport.onmessage?.({
      jsonrpc: '2.0',
      id: 99,
      method: 'sampling/createMessage',
      params: {},
    } as never)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const errorReply = replies.find(
      (reply) =>
        typeof reply === 'object' &&
        reply !== null &&
        'error' in (reply as Record<string, unknown>),
    ) as Record<string, { code: number }> | undefined
    expect(errorReply?.error?.code).toBe(-32601)
    await client.close()
    await server.close()
  })
})

describe('JsonRpcClient.setRequestHandler (R2.5 seam)', () => {
  /** Feeds one server-initiated request; resolves with the first reply sent. */
  async function replyTo(
    clientTransport: InMemoryTransport,
    request: Record<string, unknown>,
  ): Promise<Record<string, unknown> | undefined> {
    const replies: unknown[] = []
    const rawSend = clientTransport.send.bind(clientTransport)
    clientTransport.send = async (message) => {
      replies.push(message)
      await rawSend(message)
    }
    clientTransport.onmessage?.(request as never)
    await new Promise((resolve) => setTimeout(resolve, 20))
    return replies.find(
      (reply) =>
        typeof reply === 'object' &&
        reply !== null &&
        'id' in (reply as Record<string, unknown>),
    ) as Record<string, unknown> | undefined
  }

  it('answers a registered server request with the handler result', async () => {
    const { client, server, clientTransport } = await handshake()
    const seenParams: Array<Record<string, unknown> | undefined> = []
    client.setRequestHandler('sampling/createMessage', async (params) => {
      seenParams.push(params)
      return {
        role: 'assistant',
        content: { type: 'text', text: 'hi' },
        model: 'test-model',
        stopReason: 'endTurn',
      }
    })
    const reply = await replyTo(clientTransport, {
      jsonrpc: '2.0',
      id: 7,
      method: 'sampling/createMessage',
      params: { messages: [], maxTokens: 32 },
    })
    expect(seenParams.length).toBe(1)
    expect(seenParams[0]?.maxTokens).toBe(32)
    expect(reply?.result).toMatchObject({ role: 'assistant', model: 'test-model' })
    await client.close()
    await server.close()
  })

  it('maps McpHandlerError to the JSON-RPC error response (R14/R15 codes)', async () => {
    const { client, server, clientTransport } = await handshake()
    client.setRequestHandler('sampling/createMessage', async () => {
      throw new McpHandlerError(-32000, 'sampling budget exhausted')
    })
    const reply = await replyTo(clientTransport, {
      jsonrpc: '2.0',
      id: 8,
      method: 'sampling/createMessage',
      params: {},
    })
    expect(reply?.error).toEqual({ code: -32000, message: 'sampling budget exhausted' })
    await client.close()
    await server.close()
  })

  it('answers unexpected handler failures with a generic -32603, no internals', async () => {
    const { client, server, clientTransport } = await handshake()
    client.setRequestHandler('elicitation/create', async () => {
      throw new Error('secret internal stack detail')
    })
    const reply = await replyTo(clientTransport, {
      jsonrpc: '2.0',
      id: 9,
      method: 'elicitation/create',
      params: {},
    })
    const error = reply?.error as Record<string, unknown> | undefined
    expect(error?.code).toBe(-32603)
    expect(String(error?.message)).not.toContain('secret internal stack detail')
    await client.close()
    await server.close()
  })

  it('keeps -32601 after a handler is cleared with null', async () => {
    const { client, server, clientTransport } = await handshake()
    client.setRequestHandler('sampling/createMessage', async () => ({ answer: 1 }))
    client.setRequestHandler('sampling/createMessage', null)
    const reply = await replyTo(clientTransport, {
      jsonrpc: '2.0',
      id: 10,
      method: 'sampling/createMessage',
      params: {},
    })
    const error = reply?.error as Record<string, unknown> | undefined
    expect(error?.code).toBe(-32601)
    await client.close()
    await server.close()
  })
})
