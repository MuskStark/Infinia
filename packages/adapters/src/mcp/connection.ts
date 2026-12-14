import {
  CallToolResultSchema,
  ListToolsResultSchema,
} from '@modelcontextprotocol/sdk/types.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

import type {
  JsonValue,
  Logger,
  McpOperationOptions,
  McpReadResourceResult,
  McpServerState,
  McpStatus,
  McpToolResult,
} from '@infinia/v2-protocol'
import type { McpToolListing } from '@infinia/v2-agent'

import {
  JsonRpcClient,
  McpCancelledError,
  McpClosedError,
  McpRequestTimeoutError,
  McpRpcError,
} from './json-rpc.js'
import type { JsonRpcRequestHandler } from './json-rpc.js'
import { BUILTIN_SESSION_META_KEY } from './builtin.js'
import { listingExtrasOf } from './listing.js'
import { readAppResource } from './resources.js'
import type { McpConnectionConfig } from './types.js'
import { messageOf } from './types.js'

/**
 * One server's resident connection lifecycle (S-07 状态机/R7/R8/R9): at most
 * one connection per serverId (R2), the four-state machine whose transitions
 * reach the host (which turns them into `mcp.server.updated` frames), the
 * 1s×2 exponential reconnect capped at the configured maximum with no attempt
 * cap (R8), full `tools/list` paging (R9) and the R7 call outcome mapping.
 * Storage and event publication stay outside; the host callbacks receive
 * everything the service needs.
 */

export interface ConnectionHost {
  /** Every state transition (feeds the `mcp.server.updated` frame). */
  onState(serverId: string, status: McpStatus): void
  /** A fresh full tool list after connect or a list_changed notification. */
  onTools(serverId: string, tools: McpToolListing[]): void
  /** Scope-scoped logger (stdio stderr capture, R3). */
  logger: Logger
}

export interface ConnectionOptions {
  connectTimeoutMs: number
  callTimeoutMs: number
  reconnectInitialMs: number
  reconnectMaxMs: number
  clientVersion: string
  /** May be async: the builtin hosting (R31) awaits the definition's attach. */
  createTransport(config: McpConnectionConfig): Transport | Promise<Transport>
}

interface CallError {
  code: string
  message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** First text block of a CallToolResult (R7 `TOOL_EXEC_FAILED` message). */
function firstText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const first = content[0]
  if (isRecord(first) && typeof first['text'] === 'string') return first['text']
  return ''
}

export class McpConnection {
  private state: McpServerState = 'disconnected'
  private detail: string | undefined
  private client: JsonRpcClient | null = null
  private transport: Transport | null = null
  private runPromise: Promise<void> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private shouldRun = false
  private listChanged = false
  /** Server-request handlers that survive reconnects (R2.5 seam). */
  private readonly handlers = new Map<string, JsonRpcRequestHandler>()

  /** Current reconnect delay; reset to the initial value on success/stop (R8). */
  backoffMs: number

  constructor(
    readonly serverId: string,
    private config: McpConnectionConfig,
    private readonly options: ConnectionOptions,
    private readonly host: ConnectionHost,
  ) {
    this.backoffMs = options.reconnectInitialMs
  }

  /**
   * Registers (or clears with `null`) a server-request handler on this
   * connection, immediately and for every future reconnect (R2.5 seam).
   */
  setRequestHandler(method: string, handler: JsonRpcRequestHandler | null): void {
    if (handler === null) this.handlers.delete(method)
    else this.handlers.set(method, handler)
    this.client?.setRequestHandler(method, handler)
  }

  /** Live state; unknown/never-connected servers read as disconnected. */
  status(): McpStatus {
    if (this.state === 'failed' && this.detail !== undefined) {
      return { state: this.state, detail: this.detail }
    }
    return { state: this.state }
  }

  /** stdio child pid while connected (single process, R2/R3); else null. */
  childPid(): number | null {
    const pid = (this.transport as { pid?: unknown } | null)?.pid
    return typeof pid === 'number' ? pid : null
  }

  /** Applies a new configuration/enabled pair (R18 side effects live here). */
  async apply(config: McpConnectionConfig, enabled: boolean): Promise<void> {
    if (!sameConfig(this.config, config)) {
      await this.stop()
      this.config = config
    }
    if (enabled) {
      this.shouldRun = true
      void this.run().catch(() => {})
    } else {
      await this.stop()
    }
  }

  /** Ensures a connected state; resolves on success, throws on failure. */
  async run(options?: McpOperationOptions): Promise<void> {
    if (this.state === 'connected' && this.client !== null) return
    if (this.runPromise !== null) return this.runPromise
    this.clearReconnectTimer()
    const attempt = this.connect(options ?? {}).finally(() => {
      this.runPromise = null
    })
    this.runPromise = attempt
    return attempt
  }

  /** Idempotent close: cancels reconnects, in-flight calls resolve (R7). */
  async stop(): Promise<void> {
    this.shouldRun = false
    this.listChanged = false
    this.clearReconnectTimer()
    this.backoffMs = this.options.reconnectInitialMs
    const client = this.client
    this.client = null
    this.transport = null
    if (client !== null) {
      client.onClosed = undefined
      client.onNotification = undefined
      await client.close().catch(() => {})
    }
    const changed = this.state !== 'disconnected' || this.detail !== undefined
    this.detail = undefined
    this.state = 'disconnected'
    if (changed) this.host.onState(this.serverId, this.status())
  }

  /** Full `tools/list` paging against the live connection (R9). */
  async listTools(): Promise<McpToolListing[]> {
    const client = this.client
    if (client === null || this.state !== 'connected') return []
    const specs: McpToolListing[] = []
    let cursor: string | undefined
    do {
      const result = await client.request(
        'tools/list',
        cursor === undefined ? {} : { cursor },
        { timeoutMs: this.options.callTimeoutMs },
      )
      const parsed = ListToolsResultSchema.safeParse(result)
      if (!parsed.success) throw new Error('tools/list returned an invalid result')
      // The SDK result schema strips `annotations.timeoutHint`, so the R22/R33
      // extras are read from the raw entry beside the parsed one (see
      // listing.ts; parse validated every entry, so indexes align).
      const rawTools: unknown[] = Array.isArray(result['tools']) ? result['tools'] : []
      parsed.data.tools.forEach((tool, index) => {
        const extras = listingExtrasOf(rawTools[index])
        specs.push({
          name: tool.name,
          description: tool.description ?? '',
          inputSchema: (tool.inputSchema ?? { type: 'object' }) as Record<string, JsonValue>,
          ...(extras.annotations === undefined ? {} : { annotations: extras.annotations }),
          ...(extras.ui === undefined ? {} : { ui: extras.ui }),
        })
      })
      cursor = parsed.data.nextCursor
    } while (cursor !== undefined)
    return specs
  }

  /** `tools/call` with the R7 outcome mapping; never throws. */
  async callTool(
    tool: string,
    args: JsonValue,
    options?: McpOperationOptions,
  ): Promise<McpToolResult> {
    const client = this.client
    if (client === null || this.state !== 'connected') {
      return {
        ok: false,
        error: {
          code: 'MCP_NOT_CONNECTED',
          message: `server '${this.serverId}' is not connected`,
        },
      }
    }
    const timeoutMs = options?.timeoutMs ?? this.options.callTimeoutMs
    // R32a: the session rides `_meta` ONLY to a built-in server; requests to
    // external servers keep their exact shape (no `_meta` key at all).
    const sessionId = options?.sessionId
    const sessionMeta =
      this.config.transport === 'builtin' && sessionId !== undefined
        ? { _meta: { [BUILTIN_SESSION_META_KEY]: sessionId } }
        : {}
    let result: Record<string, unknown>
    try {
      result = await client.request(
        'tools/call',
        { name: tool, arguments: args, ...sessionMeta },
        {
          timeoutMs,
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        },
      )
    } catch (error) {
      return { ok: false, error: this.callErrorOf(tool, error, timeoutMs) }
    }
    const parsed = CallToolResultSchema.safeParse(result)
    if (!parsed.success) {
      return {
        ok: false,
        error: { code: 'UPSTREAM_MCP_FAILED', message: 'tools/call returned an invalid result' },
      }
    }
    if (parsed.data.isError === true) {
      return {
        ok: false,
        error: { code: 'TOOL_EXEC_FAILED', message: firstText(parsed.data.content) },
      }
    }
    const output = (parsed.data.structuredContent ?? parsed.data.content ?? null) as JsonValue
    // The answer's `_meta` rides verbatim when it is a JSON object (R23).
    const meta = parsed.data._meta
    if (isRecord(meta)) {
      return { ok: true, output, meta: meta as Record<string, JsonValue> }
    }
    return { ok: true, output }
  }

  /**
   * `resources/read` with the R29 outcome mapping; never throws (S-07 R29,
   * 〔2026-12-10〕). The request, capability gate and outcome mapping live in
   * `./resources.js`; only the connected-state check stays here.
   */
  async readResource(uri: string, options?: McpOperationOptions): Promise<McpReadResourceResult> {
    const client = this.client
    if (client === null || this.state !== 'connected') {
      return {
        ok: false,
        error: {
          code: 'MCP_NOT_CONNECTED',
          message: `server '${this.serverId}' is not connected`,
        },
      }
    }
    return readAppResource(client, this.serverId, uri, options, this.options.callTimeoutMs)
  }

  private callErrorOf(tool: string, error: unknown, timeoutMs: number): CallError {
    if (error instanceof McpRequestTimeoutError) {
      return {
        code: 'UPSTREAM_TIMEOUT',
        message: `tools/call '${tool}' timed out after ${timeoutMs}ms`,
      }
    }
    if (error instanceof McpCancelledError) {
      return { code: 'UPSTREAM_CANCELLED', message: `tools/call '${tool}' was cancelled` }
    }
    if (error instanceof McpRpcError) {
      return { code: 'UPSTREAM_MCP_FAILED', message: error.message }
    }
    // McpClosedError and transport send failures: not connected any more (R7).
    return {
      code: 'MCP_NOT_CONNECTED',
      message: `server '${this.serverId}' is not connected`,
    }
  }

  private async connect(options: McpOperationOptions): Promise<void> {
    if (this.client !== null) {
      const stale = this.client
      this.client = null
      stale.onClosed = undefined
      await stale.close().catch(() => {})
    }
    this.setState('connecting')
    try {
      // The injected factory (ConnectionOptions.createTransport) is honored —
      // it defaults to the stdio/http/sse builder, resolves `builtin` against
      // the registered definitions (R31) and lets tests inject in-memory
      // transports (R2.4 option, used by the R2.5 handler seam).
      let transport: Transport
      try {
        transport = await this.options.createTransport(this.config)
      } catch (error) {
        throw new Error(`failed to build MCP transport: ${messageOf(error)}`)
      }
      this.transport = transport
      this.wireStderr(transport)
      const client = await JsonRpcClient.connect(transport, {
        timeoutMs: options.timeoutMs ?? this.options.connectTimeoutMs,
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
        clientVersion: this.options.clientVersion,
      })
      this.client = client
      this.backoffMs = this.options.reconnectInitialMs
      for (const [method, handler] of this.handlers) {
        client.setRequestHandler(method, handler)
      }
      client.onClosed = () => this.handleClosed()
      client.onNotification = (method) => {
        if (method === 'notifications/tools/list_changed' && this.listChanged) {
          void this.refreshTools().catch(() => {})
        }
      }
      this.listChanged = this.readToolsCapability(client)
      this.setState('connected')
      await this.refreshTools()
    } catch (error) {
      const message = messageOf(error)
      // The handshake may have succeeded before the listing failed: close
      // that connection (with a stdio server, its child process) instead of
      // dropping it — a reconnect opens the next one beside it otherwise.
      const stale = this.client
      this.client = null
      this.transport = null
      if (stale !== null) {
        stale.onClosed = undefined
        await stale.close().catch(() => {})
      }
      this.setState('failed', message)
      if (this.shouldRun) this.scheduleReconnect()
      throw error instanceof Error ? error : new Error(message)
    }
  }

  private readToolsCapability(client: JsonRpcClient): boolean {
    const capabilities = client.serverCapabilities
    if (capabilities === undefined) return false
    const tools = capabilities['tools']
    return isRecord(tools) && tools['listChanged'] === true
  }

  private async refreshTools(): Promise<void> {
    const tools = await this.listTools()
    this.host.onTools(this.serverId, tools)
  }

  private handleClosed(): void {
    this.client = null
    this.transport = null
    if (this.state === 'disconnected') return
    this.setState('failed', 'connection closed')
    if (this.shouldRun) this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer()
    const delay = this.backoffMs
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.reconnectMaxMs)
    const timer = setTimeout(() => {
      this.reconnectTimer = null
      void this.run().catch(() => {})
    }, delay)
    timer.unref()
    this.reconnectTimer = timer
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private setState(next: McpServerState, detail?: string): void {
    const changed = this.state !== next || this.detail !== detail
    this.state = next
    this.detail = detail
    if (changed) {
      this.host.onState(this.serverId, this.status())
    }
  }

  private wireStderr(transport: Transport): void {
    const stderr = (
      transport as {
        stderr?: { on(event: string, listener: (chunk: unknown) => void): void } | null
      }
    ).stderr
    if (stderr === undefined || stderr === null) return
    stderr.on('data', (chunk: unknown) => {
      const text =
        typeof chunk === 'string'
          ? chunk
          : typeof chunk === 'object' && chunk !== null && 'toString' in chunk
            ? String(chunk)
            : ''
      if (text !== '') this.host.logger.debug('mcp server stderr', { text })
    })
  }
}

/** Field-wise config equality; a changed config forces a fresh connection. */
function sameConfig(left: McpConnectionConfig, right: McpConnectionConfig): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}
