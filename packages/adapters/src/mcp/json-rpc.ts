import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'

import { messageOf } from './types.js'

/**
 * Thin JSON-RPC client over an official SDK transport (S-07 R6/R21; R1/R6 as
 * revised 〔2026-12-10〕). The SDK `Client` class negotiates its own protocol
 * versions, so the handshake is written here instead: the client always sends
 * `protocolVersion: "2025-11-25"` (R1), declares the MCP Apps extension,
 * accepts the two supported answer versions and remembers the negotiated one
 * (R6), and multiplexes requests by numeric id (R2). Unknown server
 * notifications are dropped silently and unknown server requests answer
 * -32601 (R21).
 */

/** The protocol version this client offers (S-07 R1, 〔2026-12-10〕). */
export const MCP_PROTOCOL_VERSION = '2025-11-25'

/** Answer versions the handshake accepts (R6, 〔2026-12-10〕: two values). */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const

/** Deadline passed without a response (R7 → `UPSTREAM_TIMEOUT`). */
export class McpRequestTimeoutError extends Error {
  constructor(what: string) {
    super(`${what} timed out`)
    this.name = 'McpRequestTimeoutError'
  }
}

/** Abort signal fired before the response arrived (R7 → `UPSTREAM_CANCELLED`). */
export class McpCancelledError extends Error {
  constructor(what: string) {
    super(`${what} was cancelled`)
    this.name = 'McpCancelledError'
  }
}

/** Transport or connection closed while calls were in flight (R7 → `MCP_NOT_CONNECTED`). */
export class McpClosedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'McpClosedError'
  }
}

/** JSON-RPC error result from the server (R7 → `UPSTREAM_MCP_FAILED`). */
export class McpRpcError extends Error {
  readonly rpcCode: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'McpRpcError'
    this.rpcCode = code
  }
}

/** Version negotiation failure (R6: `lastError` names both versions). */
export class McpVersionMismatchError extends Error {
  readonly expected: string
  readonly received: string

  constructor(expected: string, received: string) {
    super(
      `server answered protocolVersion ${received}; this client requires ${expected}`,
    )
    this.name = 'McpVersionMismatchError'
    this.expected = expected
    this.received = received
  }
}

/**
 * Server-visible JSON-RPC error raised by a request handler (R2.5 seam):
 * the negotiation pipeline turns it into the error response verbatim —
 * the message is composed for the MCP server, not the user.
 */
export class McpHandlerError extends Error {
  readonly rpcCode: number

  constructor(rpcCode: number, message: string) {
    super(message)
    this.name = 'McpHandlerError'
    this.rpcCode = rpcCode
  }
}

/**
 * Handler for one server-initiated request method (R2.5): receives the
 * request params and resolves with the JSON-RPC result object. Throws
 * {@link McpHandlerError} for server-visible policy errors; any other
 * failure answers a generic -32603 without internals.
 */
export type JsonRpcRequestHandler = (
  params: Record<string, unknown> | undefined,
) => Promise<Record<string, unknown>>

interface PendingCall {
  resolve(result: Record<string, unknown>): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout> | undefined
  signal: AbortSignal | undefined
  onAbort: (() => void) | undefined
}

export interface JsonRpcRequestOptions {
  timeoutMs?: number
  signal?: AbortSignal | undefined
}

export interface JsonRpcConnectOptions {
  /** Deadline for the whole handshake (transport start + initialize). */
  timeoutMs: number
  signal?: AbortSignal | undefined
  /** Version string of the embedding build, reported as clientInfo.version. */
  clientVersion: string
}

/** `true` when the value is a plain JSON object (not array/null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `true` when the value is one of the accepted initialize answers (R6). */
function isSupportedVersion(version: unknown): version is (typeof SUPPORTED_PROTOCOL_VERSIONS)[number] {
  return (
    typeof version === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version)
  )
}

export class JsonRpcClient {
  /** The initialize result captured during the handshake. */
  serverCapabilities: Record<string, unknown> | undefined

  /** The version accepted during `connect` (R6); undefined before it. */
  protocolVersion: string | undefined

  onClosed?: (() => void) | undefined
  onError?: ((error: Error) => void) | undefined
  onNotification?: ((method: string, params: Record<string, unknown> | undefined) => void) | undefined

  private nextId = 0
  private readonly pending = new Map<number, PendingCall>()
  private readonly handlers = new Map<string, JsonRpcRequestHandler>()
  private closed = false

  private constructor(private readonly transport: Transport) {
    transport.onmessage = (message: JSONRPCMessage) => this.handleMessage(message)
    transport.onclose = () => this.handleTransportClose()
    transport.onerror = (error: Error) => this.onError?.(error)
  }

  /**
   * Registers (or clears with `null`) the handler for one server-initiated
   * request method (R2.5 seam, mirroring the SDK's `client.setRequestHandler`).
   * Methods without a handler keep answering -32601 (R21).
   */
  setRequestHandler(method: string, handler: JsonRpcRequestHandler | null): void {
    if (handler === null) this.handlers.delete(method)
    else this.handlers.set(method, handler)
  }

  /** Starts the transport, performs the initialize handshake and fires
   *  `notifications/initialized`. Any failure closes the transport again. */
  static async connect(transport: Transport, options: JsonRpcConnectOptions): Promise<JsonRpcClient> {
    const client = new JsonRpcClient(transport)
    const handshake = (async () => {
      await transport.start()
      const result = await client.request(
        'initialize',
        {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            sampling: {},
            elicitation: {},
            extensions: {
              'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
            },
          },
          clientInfo: { name: 'infinia', version: options.clientVersion },
        },
      )
      const version = result['protocolVersion']
      if (!isSupportedVersion(version)) {
        throw new McpVersionMismatchError(MCP_PROTOCOL_VERSION, String(version))
      }
      client.protocolVersion = version
      if (isRecord(result['capabilities'])) client.serverCapabilities = result['capabilities']
      transport.setProtocolVersion?.(version)
      await client.notify('notifications/initialized')
    })()
    try {
      await raceWithDeadline(handshake, options.timeoutMs, 'initialize handshake', options.signal)
      return client
    } catch (error) {
      await client.close()
      throw error
    }
  }

  /** Sends one request and waits for the matching response (or deadline/abort). */
  async request(
    method: string,
    params: Record<string, unknown> | undefined,
    options?: JsonRpcRequestOptions,
  ): Promise<Record<string, unknown>> {
    if (this.closed) throw new McpClosedError('connection closed')
    const id = ++this.nextId
    const call = new Promise<Record<string, unknown>>((resolve, reject) => {
      const pending: PendingCall = { resolve, reject, timer: undefined, signal: options?.signal, onAbort: undefined }
      if (options?.timeoutMs !== undefined) {
        pending.timer = setTimeout(() => {
          this.settle(id, new McpRequestTimeoutError(`${method} after ${options.timeoutMs}ms`))
        }, options.timeoutMs)
      }
      const signal = options?.signal
      if (signal !== undefined) {
        if (signal.aborted) {
          pending.onAbort = () => this.settle(id, new McpCancelledError(method))
        } else {
          pending.onAbort = () => this.settle(id, new McpCancelledError(method))
          signal.addEventListener('abort', pending.onAbort, { once: true })
        }
      }
      this.pending.set(id, pending)
      if (signal !== undefined && signal.aborted) pending.onAbort?.()
    })
    try {
      await this.transport.send({
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined ? {} : { params }),
      } as JSONRPCMessage)
    } catch (error) {
      this.settle(id, new McpClosedError(messageOf(error)))
    }
    return call
  }

  /** Fire-and-forget notification; failures surface as a closed error. */
  async notify(method: string, params?: Record<string, unknown>): Promise<void> {
    if (this.closed) throw new McpClosedError('connection closed')
    try {
      await this.transport.send({
        jsonrpc: '2.0',
        method,
        ...(params === undefined ? {} : { params }),
      } as JSONRPCMessage)
    } catch (error) {
      throw new McpClosedError(messageOf(error))
    }
  }

  /** Idempotent close: pending calls reject with {@link McpClosedError}. */
  async close(): Promise<void> {
    if (this.closed) {
      return
    }
    this.closed = true
    const transport = this.transport
    transport.onclose = undefined
    transport.onmessage = undefined
    transport.onerror = undefined
    for (const id of [...this.pending.keys()]) {
      this.settle(id, new McpClosedError('connection closed by client'))
    }
    try {
      await transport.close()
    } catch {
      // Closing an already-dead transport must not mask the original outcome.
    }
  }

  private settle(id: number, error?: Error, result?: Record<string, unknown>): void {
    const pending = this.pending.get(id)
    if (pending === undefined) {
      return
    }
    this.pending.delete(id)
    if (pending.timer !== undefined) clearTimeout(pending.timer)
    if (pending.signal !== undefined && pending.onAbort !== undefined) {
      pending.signal.removeEventListener('abort', pending.onAbort)
    }
    if (error !== undefined) pending.reject(error)
    else pending.resolve(result ?? {})
  }

  private handleTransportClose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    for (const id of [...this.pending.keys()]) {
      this.settle(id, new McpClosedError('connection closed'))
    }
    this.onClosed?.()
  }

  private handleMessage(raw: JSONRPCMessage): void {
    if (this.closed) {
      return
    }
    const parsed = JSONRPCMessageSchema.safeParse(raw)
    if (!parsed.success) {
      return
    }
    const message = parsed.data
    if (!('method' in message)) {
      // A response (result or error) routed by id.
      if (!isRecord(message) || !('id' in message)) return
      const id = message['id']
      if (typeof id !== 'number' && typeof id !== 'string') return
      const numeric = typeof id === 'number' ? id : Number.NaN
      const pending = this.pending.has(numeric) ? numeric : undefined
      if (pending === undefined) return
      if ('error' in message && isRecord(message['error'])) {
        const code = message['error']['code']
        const text = message['error']['message']
        this.settle(
          numeric,
          new McpRpcError(
            typeof code === 'number' ? code : -32000,
            typeof text === 'string' ? text : 'unknown MCP error',
          ),
        )
      } else if ('result' in message) {
        const result = message['result']
        this.settle(numeric, undefined, isRecord(result) ? result : {})
      } else {
        this.settle(numeric, new McpClosedError('malformed response'))
      }
      return
    }
    if ('id' in message && message['id'] !== undefined) {
      // A server-initiated request: routed to the registered handler if one
      // exists (R2.5 seam), -32601 otherwise (R21).
      const handler = this.handlers.get(String(message['method']))
      if (handler === undefined) {
        void this.transport
          .send({
            jsonrpc: '2.0',
            id: message['id'],
            error: { code: -32601, message: `method '${String(message['method'])}' is not found` },
          } as JSONRPCMessage)
          .catch(() => {})
        return
      }
      const params = message['params']
      void handler(isRecord(params) ? params : undefined).then(
        (result) => {
          void this.transport
            .send({ jsonrpc: '2.0', id: message['id'], result } as JSONRPCMessage)
            .catch(() => {})
        },
        (error: unknown) => {
          const rpcError =
            error instanceof McpHandlerError
              ? { code: error.rpcCode, message: error.message }
              : { code: -32603, message: 'internal error' }
          if (!(error instanceof McpHandlerError)) {
            this.onError?.(error instanceof Error ? error : new Error(String(error)))
          }
          void this.transport
            .send({
              jsonrpc: '2.0',
              id: message['id'],
              error: rpcError,
            } as JSONRPCMessage)
            .catch(() => {})
        },
      )
      return
    }
    // A notification: unknown ones are dropped silently (R21).
    const params = message['params']
    this.onNotification?.(
      String(message['method']),
      isRecord(params) ? params : undefined,
    )
  }
}

/** Races `promise` against a deadline and an abort signal (handshake only). */
function raceWithDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  what: string,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = (): void => {
      cleanup()
      reject(new McpCancelledError(what))
    }
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (signal !== undefined) {
      if (signal.aborted) {
        reject(new McpCancelledError(what))
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    timer = setTimeout(() => {
      cleanup()
      reject(new McpRequestTimeoutError(what))
    }, timeoutMs)
    promise.then(
      (value) => {
        cleanup()
        resolve(value)
      },
      (error: unknown) => {
        cleanup()
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}
