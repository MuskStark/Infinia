import type { JsonValue } from '../../http/workflow.js'
import type {
  McpPort,
  McpReadResourceResult,
  McpServerState,
  McpStatus,
  McpToolResult,
  McpToolSpec,
} from '../mcp.js'

/** Recorded `callTool` invocation. */
export interface McpCall {
  serverId: string
  tool: string
  args: JsonValue
}

/**
 * Drivable `McpPort`: per-server state and tool lists are programmable,
 * tool results are queued per call (falling back to a configurable default),
 * and every lifecycle call is recorded. It does not simulate deadlines —
 * tests program the `{ok:false, error:{code:'UPSTREAM_TIMEOUT'}}` result they
 * need, exactly as a real adapter would resolve it.
 */
export class FakeMcpPort implements McpPort {
  readonly connections: string[] = []
  readonly disconnections: string[] = []
  readonly calls: McpCall[] = []

  private readonly states = new Map<string, McpServerState>()
  private readonly details = new Map<string, string>()
  private readonly tools = new Map<string, McpToolSpec[]>()
  private queue: McpToolResult[] = []
  private fallback: McpToolResult = {
    ok: false,
    error: { code: 'MCP_NO_SCRIPT', message: 'FakeMcpPort has no queued result for this call' },
  }

  /** Program the tool list returned by `listTools(serverId)`. */
  setTools(serverId: string, tools: McpToolSpec[]): void {
    this.tools.set(serverId, tools)
  }

  /** Force state (and optional detail) without going through connect/disconnect. */
  setState(serverId: string, state: McpServerState, detail?: string): void {
    this.states.set(serverId, state)
    if (detail === undefined) this.details.delete(serverId)
    else this.details.set(serverId, detail)
  }

  /** Queue the result returned by the next `callTool`. */
  enqueue(result: McpToolResult): void {
    this.queue.push(result)
  }

  /** Result used when the queue is empty. */
  setFallback(result: McpToolResult): void {
    this.fallback = result
  }

  async connect(serverId: string): Promise<void> {
    this.connections.push(serverId)
    this.states.set(serverId, 'connected')
    this.details.delete(serverId)
  }

  async listTools(serverId: string): Promise<McpToolSpec[]> {
    return this.tools.get(serverId) ?? []
  }

  async callTool(serverId: string, tool: string, args: JsonValue): Promise<McpToolResult> {
    this.calls.push({ serverId, tool, args })
    if (this.states.get(serverId) !== 'connected') {
      return {
        ok: false,
        error: { code: 'MCP_NOT_CONNECTED', message: `server '${serverId}' is not connected` },
      }
    }
    return this.queue.shift() ?? this.fallback
  }

  /**
   * The fake models no resources, so every read resolves the structured
   * not-connected error (S-07 R29); a resource-modeling fake would override
   * this.
   */
  async readResource(_serverId: string, _uri: string): Promise<McpReadResourceResult> {
    return { ok: false, error: { code: 'MCP_NOT_CONNECTED', message: 'not connected' } }
  }

  async disconnect(serverId: string): Promise<void> {
    this.disconnections.push(serverId)
    this.states.set(serverId, 'disconnected')
    this.details.delete(serverId)
  }

  async status(serverId: string): Promise<McpStatus> {
    const state = this.states.get(serverId) ?? 'disconnected'
    const detail = this.details.get(serverId)
    return detail === undefined ? { state } : { state, detail }
  }
}
