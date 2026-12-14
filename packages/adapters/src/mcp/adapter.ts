import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

import type {
  JsonValue,
  Logger,
  McpOperationOptions,
  McpPort,
  McpReadResourceResult,
  McpStatus,
  McpToolResult,
  TestResult,
} from '@infinia/v2-protocol'
import type { McpToolListing } from '@infinia/v2-agent'

import { createBuiltinClientTransport } from './builtin.js'
import { McpConnection, type ConnectionHost, type ConnectionOptions } from './connection.js'
import type { JsonRpcRequestHandler } from './json-rpc.js'
import { probeMcpServer } from './probe.js'
import { defaultCreateTransport } from './transports.js'
import type { BuiltinServerDefinition, McpAdapterOptions, McpConnectionConfig } from './types.js'
import { CALL_TIMEOUT_MS, CONNECT_TIMEOUT_MS, RECONNECT_INITIAL_MS, RECONNECT_MAX_MS } from './types.js'

/**
 * The `McpPort` implementation (S-07): per-server resident connections with
 * the agent-facing extras (`apply`/`forget`/`probe`/state & tool listeners).
 * Every server keeps exactly one connection (R2); the agent's server service
 * drives lifecycle through `apply`, everything else goes through the port.
 * Built-in servers (R31, 〔2026-12-10〕) ride the same connections: their
 * definitions are registered here and resolved per connection.
 */

/**
 * Handler for one server-initiated request method across every connection
 * (R2.5 seam, mirroring the SDK's `client.setRequestHandler`): receives the
 * server id plus the request params and resolves with the JSON-RPC result.
 */
export type McpClientRequestHandler = (
  serverId: string,
  params: Record<string, unknown> | undefined,
) => Promise<Record<string, unknown>>

function noopLogger(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => noopLogger(),
  }
}

const NOOP_LOGGER = noopLogger()

export class McpClientAdapter implements McpPort {
  private readonly connections = new Map<string, McpConnection>()
  /** Built-in server definitions by id (R31); a re-registration replaces. */
  private readonly builtins = new Map<string, BuiltinServerDefinition>()
  private readonly options: Required<
    Omit<McpAdapterOptions, 'logger' | 'createTransport'>
  > & { createTransport: (config: McpConnectionConfig) => Transport }
  private readonly logger: Logger
  private readonly requestHandlers = new Map<string, McpClientRequestHandler>()
  private stateListener:
    | ((serverId: string, status: McpStatus) => void)
    | undefined
  private toolsListener:
    | ((serverId: string, tools: McpToolListing[]) => void)
    | undefined

  constructor(options: McpAdapterOptions = {}) {
    this.options = {
      connectTimeoutMs: options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
      callTimeoutMs: options.callTimeoutMs ?? CALL_TIMEOUT_MS,
      reconnectInitialMs: options.reconnectInitialMs ?? RECONNECT_INITIAL_MS,
      reconnectMaxMs: options.reconnectMaxMs ?? RECONNECT_MAX_MS,
      clientVersion: options.clientVersion ?? '0.0.0',
      createTransport: options.createTransport ?? defaultCreateTransport,
    }
    const base = options.logger ?? NOOP_LOGGER
    this.logger = base.child({ scope: 'mcp' })
  }

  /** Registers the single state listener (the agent's service). */
  onConnectionState(listener: (serverId: string, status: McpStatus) => void): void {
    this.stateListener = listener
  }

  /**
   * Registers the single tool-list listener (the agent's service). The
   * listings carry the R22/R33 extras (`ui`, `annotations.timeoutHint`);
   * the protocol `McpPort` type stays `McpToolSpec` by design — the extras
   * travel beside it, like the agent's `McpRuntimePort`.
   */
  onToolsChanged(listener: (serverId: string, tools: McpToolListing[]) => void): void {
    this.toolsListener = listener
  }

  /**
   * Registers (or clears with `null`) the handler for one server-initiated
   * request method (R2.5 seam, SDK-style `setRequestHandler`). Applies to
   * existing and future connections; handlers receive the server id so one
   * closure can serve every configured server.
   */
  setRequestHandler(method: string, handler: McpClientRequestHandler | null): void {
    if (handler === null) this.requestHandlers.delete(method)
    else this.requestHandlers.set(method, handler)
    for (const connection of this.connections.values()) {
      const wrapped: JsonRpcRequestHandler | null =
        handler === null ? null : (params) => handler(connection.serverId, params)
      connection.setRequestHandler(method, wrapped)
    }
  }

  /**
   * Declares (or replaces) a built-in server definition (R31). Storage only:
   * the connection is created by a later `apply` with the definition's id.
   */
  registerBuiltin(definition: BuiltinServerDefinition): void {
    this.builtins.set(definition.id, definition)
  }

  /** Forgets the builtin's connection and drops its definition (R31). */
  async unregisterBuiltin(id: string): Promise<void> {
    this.builtins.delete(id)
    await this.forget(id)
  }

  /** Upserts the connection config and drives the enabled lifecycle (R18). */
  async apply(serverId: string, config: McpConnectionConfig, enabled: boolean): Promise<void> {
    const existing = this.connections.get(serverId)
    if (existing !== undefined) {
      await existing.apply(config, enabled)
      return
    }
    const connection = new McpConnection(serverId, config, this.connectionOptions(serverId), this.host())
    // Stored server-request handlers apply to every new connection (R2.5).
    for (const [method, handler] of this.requestHandlers) {
      connection.setRequestHandler(method, (params) => handler(serverId, params))
    }
    this.connections.set(serverId, connection)
    await connection.apply(config, enabled)
  }

  /** Disconnects and forgets the server entirely (DELETE, R18). */
  async forget(serverId: string): Promise<void> {
    const connection = this.connections.get(serverId)
    this.connections.delete(serverId)
    if (connection !== undefined) await connection.stop()
  }

  /**
   * R19 one-shot probe; independent of resident connections. A builtin never
   * probes (it answers ok itself, R31): `{ok:true, latencyMs:0}` without
   * opening a connection.
   */
  async probe(config: McpConnectionConfig): Promise<TestResult> {
    if (config.transport === 'builtin') return { ok: true, latencyMs: 0 }
    return probeMcpServer(config, { timeoutMs: this.options.connectTimeoutMs })
  }

  /** stdio child pid of a connected server (tests: exactly one, R2/E1). */
  childPid(serverId: string): number | null {
    return this.connections.get(serverId)?.childPid() ?? null
  }

  /** Stops every connection; used on shutdown and in tests. */
  async dispose(): Promise<void> {
    for (const [serverId, connection] of [...this.connections]) {
      await connection.stop()
      this.connections.delete(serverId)
    }
  }

  // --- McpPort -------------------------------------------------------------

  async connect(serverId: string, options?: McpOperationOptions): Promise<void> {
    const connection = this.connections.get(serverId)
    if (connection === undefined) {
      throw new Error(`server '${serverId}' does not exist (MCP_SERVER_NOT_FOUND)`)
    }
    await connection.run(options)
  }

  /** Listings of a connected server; the entries carry the R22/R33 extras. */
  async listTools(serverId: string): Promise<McpToolListing[]> {
    const connection = this.connections.get(serverId)
    if (connection === undefined) return []
    return connection.listTools().catch(() => [])
  }

  async callTool(
    serverId: string,
    tool: string,
    args: JsonValue,
    options?: McpOperationOptions,
  ): Promise<McpToolResult> {
    const connection = this.connections.get(serverId)
    if (connection === undefined) {
      return {
        ok: false,
        error: {
          code: 'MCP_NOT_CONNECTED',
          message: `server '${serverId}' is not connected`,
        },
      }
    }
    return connection.callTool(tool, args, options)
  }

  async readResource(
    serverId: string,
    uri: string,
    options?: McpOperationOptions,
  ): Promise<McpReadResourceResult> {
    const connection = this.connections.get(serverId)
    if (connection === undefined) {
      return {
        ok: false,
        error: {
          code: 'MCP_NOT_CONNECTED',
          message: `server '${serverId}' is not connected`,
        },
      }
    }
    return connection.readResource(uri, options)
  }

  async disconnect(serverId: string): Promise<void> {
    const connection = this.connections.get(serverId)
    if (connection !== undefined) await connection.stop()
  }

  async status(serverId: string): Promise<McpStatus> {
    const connection = this.connections.get(serverId)
    return connection === undefined ? { state: 'disconnected' } : connection.status()
  }

  // --- internals -----------------------------------------------------------

  private connectionOptions(serverId: string): ConnectionOptions {
    return {
      connectTimeoutMs: this.options.connectTimeoutMs,
      callTimeoutMs: this.options.callTimeoutMs,
      reconnectInitialMs: this.options.reconnectInitialMs,
      reconnectMaxMs: this.options.reconnectMaxMs,
      clientVersion: this.options.clientVersion,
      createTransport: (config) => this.createTransport(serverId, config),
    }
  }

  /**
   * Resolves one connection's transport: non-builtin configs go through the
   * configured factory, `builtin` builds a fresh in-memory pair against the
   * definition registered for this server id (R31) — without one, the build
   * fails and the connection reports `failed` with this message.
   */
  private createTransport(
    serverId: string,
    config: McpConnectionConfig,
  ): Transport | Promise<Transport> {
    if (config.transport !== 'builtin') return this.options.createTransport(config)
    const definition = this.builtins.get(serverId)
    if (definition === undefined) {
      throw new Error(`no built-in MCP server is registered under id '${serverId}'`)
    }
    return createBuiltinClientTransport(definition)
  }

  private host(): ConnectionHost {
    return {
      onState: (serverId, status) => this.stateListener?.(serverId, status),
      onTools: (serverId, tools) => this.toolsListener?.(serverId, tools),
      logger: this.logger,
    }
  }
}
