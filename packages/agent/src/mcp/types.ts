import type { JsonValue, McpReadResourceResult, McpStatus, McpToolResult, McpTransport, TestResult } from '@infinia/v2-protocol'

/**
 * MCP domain types the core owns (S-07): the connection-config slice of an
 * McpServer record, the runtime seam the adapter implements (a structural
 * superset of the protocol `McpPort` — the service also drives lifecycle) and
 * the richer tool listing that carries the untrusted `annotations` hint the
 * R11 capability mapping consumes (`McpToolSpec` stays hint-free on the
 * port, so the hint travels beside it).
 */

/** The connection-relevant slice of an McpServer record (S-15). */
export interface McpConnectionConfig {
  transport: McpTransport
  /** stdio only: executable, spawned directly without a shell (R3). */
  command?: string
  /** stdio only. */
  args?: string[]
  /** http/sse only: endpoint URL. */
  url?: string
  /** http/sse only: static request headers (R4/R5, incl. Authorization). */
  headers?: Record<string, string>
}

/** Behavior hints of one `tools/list` entry (S-07 R11); untrusted by design. */
export interface McpToolAnnotations {
  readOnlyHint?: boolean | undefined
  /**
   * R33 (〔2026-12-10〕): positive-integer ms hint for this tool's call
   * deadline; the projection clamps it to [30_000, 600_000] when valid.
   */
  timeoutHint?: number | undefined
}

/**
 * R22 (〔2026-12-10〕): the App binding of one `tools/list` entry, pre-parsed
 * by the adapter from `_meta.ui.resourceUri` or the legacy
 * `_meta["ui/resourceUri"]` key. The projection re-validates the shape (the
 * `ui://` prefix) — untrusted by design, like the annotations.
 */
export interface McpToolUi {
  resourceUri: string
  visibility?: ('model' | 'app')[] | undefined
}

/** One `tools/list` entry plus the annotation hint and App binding (R9/R11/R22). */
export interface McpToolListing {
  name: string
  description: string
  inputSchema: Record<string, JsonValue>
  annotations?: McpToolAnnotations | undefined
  /** Absent → unbound (R22: other types/prefixes are ignored, not errors). */
  ui?: McpToolUi | undefined
}

export interface McpConnectOptions {
  timeoutMs?: number
}

/**
 * Attribution of one in-flight `callTool` (S-07 R13–R16, card MCP 收尾): the
 * session turn the projected tool runs in. The composition root registers it
 * per serverId at call time, so a `sampling/createMessage` / `elicitation/create`
 * arriving while the call is outstanding maps onto that session and turn;
 * calls without an owner (the HTTP tools/call route) stay unattributed.
 */
export interface McpCallOwner {
  sessionId: string
  turnId: string
}

export interface McpCallOptions {
  timeoutMs?: number
  signal?: AbortSignal
  /** Set by the projected tools; absent for route-invoked calls. */
  owner?: McpCallOwner
  /**
   * The session the call belongs to (specs/mcp R32a). Built-in servers resolve
   * their workspace root from it; it never rides a request to an external server.
   */
  sessionId?: string
}

/**
 * The seam between the service and the adapter. Everything beyond `McpPort`
 * exists so the service can persist configuration changes (R18), probe (R19)
 * and subscribe to connection transitions and tool lists (R9).
 */
export interface McpRuntimePort {
  /** Upserts the config and starts/stops the resident connection. */
  apply(serverId: string, config: McpConnectionConfig, enabled: boolean): Promise<void>
  /** Disconnects and forgets the server entirely (DELETE). */
  forget(serverId: string): Promise<void>
  connect(serverId: string, options?: McpConnectOptions): Promise<void>
  disconnect(serverId: string): Promise<void>
  listTools(serverId: string): Promise<McpToolListing[]>
  callTool(
    serverId: string,
    tool: string,
    args: JsonValue,
    options?: McpCallOptions,
  ): Promise<McpToolResult>
  /**
   * R29 (〔2026-12-10〕): `resources/read` against the resident connection;
   * resolves — never throws — with the structured port outcome (see the
   * `McpPort.readResource` documentation for the code set).
   */
  readResource(serverId: string, uri: string, options?: { signal?: AbortSignal }): Promise<McpReadResourceResult>
  status(serverId: string): Promise<McpStatus>
  /** R19: one-shot probe, independent of the resident connection. */
  probe(config: McpConnectionConfig): Promise<TestResult>
  /** Registers the single connection-state listener. */
  onConnectionState(listener: (serverId: string, status: McpStatus) => void): void
  /** Registers the single tool-list listener (fresh full lists only). */
  onToolsChanged(listener: (serverId: string, tools: McpToolListing[]) => void): void
}

/**
 * Coded failures of the MCP directory service. The HTTP status mapping lives
 * in the server package (a later card); the intended statuses of the codes
 * added for MCP Apps (〔2026-12-10〕): MCP_SERVER_BUILTIN → 409,
 * PERMISSION_DENIED → 403, APPROVAL_NOT_FOUND → 404, APPROVAL_CONFLICT → 409,
 * SESSION_NOT_FOUND → 404.
 */
export type McpErrorCode =
  | 'INVALID_BODY'
  | 'INVALID_QUERY'
  | 'MCP_SERVER_NOT_FOUND'
  | 'TOOL_NOT_FOUND'
  | 'UPSTREAM_MCP_FAILED'
  | 'UPSTREAM_TIMEOUT'
  // S-07 R28/R31 (〔2026-12-10〕): the App forwarding and the builtin records.
  | 'MCP_SERVER_BUILTIN'
  | 'PERMISSION_DENIED'
  | 'APPROVAL_NOT_FOUND'
  | 'APPROVAL_CONFLICT'
  | 'SESSION_NOT_FOUND'
  // S-07 R29 (〔2026-12-10〕): the readResource mapping (port codes, one-to-one).
  | 'RESOURCE_NOT_FOUND'
  | 'RESOURCE_UNSUPPORTED'

/** Coded failure; `path` names the offending body field for `INVALID_BODY`. */
export class McpServiceError extends Error {
  readonly code: McpErrorCode
  readonly path: string | undefined

  constructor(code: McpErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'McpServiceError'
    this.code = code
    this.path = path
  }
}
