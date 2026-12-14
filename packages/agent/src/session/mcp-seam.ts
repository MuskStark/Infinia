import type { PermissionBrokerService } from '../permission/index.js'
import type { Sandbox } from '../permission/index.js'

/**
 * The MCP callback seam (S-07 R13–R16, card MCP 收尾), moved to its own
 * module by card P2 (500-line rule): what the composition root's MCP glue
 * receives per session. All reads are live closures — a session PATCH
 * (model, sandbox) or the turn advancing takes effect on the next MCP
 * request. specs/projects R4 (card P2): `workspaceRoot()` reads the
 * session's OWN root, not a process-wide binding.
 */
export interface McpSessionCallbackSeam {
  sessionId: string
  /** The session's broker: approval frames fold into this session's log. */
  broker: PermissionBrokerService
  /** The session's workspace root for the negotiation context (S-03 R14). */
  workspaceRoot(): string | null
  /** Effective sandbox at request time (S-03 decision line). */
  sandbox(): Sandbox
  /** The session's own model id; null = resolveChat falls to the default. */
  model(): string | null
  /** Active turn id, or null while idle (MCP calls only run inside turns). */
  activeTurnId(): string | null
  /** The active turn's abort signal; null when idle (cancellation → cancel). */
  turnSignal(): AbortSignal | null
}
