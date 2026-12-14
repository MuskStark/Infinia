import type { Logger } from '@infinia/v2-protocol'
import type { McpTransport } from '@infinia/v2-protocol'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'

/**
 * Adapter-internal types for the MCP client (S-07): one persisted record's
 * connection configuration, adapter options and the error surface. The
 * lifecycle itself lives in `connection.ts` / `adapter.ts`.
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

export interface McpAdapterOptions {
  /** Handshake deadline; S-07 R6/R20 use 10_000. */
  connectTimeoutMs?: number
  /** Default `tools/call` deadline; S-07 R7 uses 30_000. */
  callTimeoutMs?: number
  /** First reconnect delay; S-07 R8 uses 1_000. */
  reconnectInitialMs?: number
  /** Reconnect delay cap; S-07 R8 uses 600_000 (no attempt cap). */
  reconnectMaxMs?: number
  /** Build version reported as `clientInfo.version` in the handshake (R6). */
  clientVersion?: string
  /** Destination for stdio stderr capture and lifecycle diagnostics (R3). */
  logger?: Logger
  /** Transport factory override (tests inject in-memory transports). */
  createTransport?: (config: McpConnectionConfig) => Transport
}

export const CONNECT_TIMEOUT_MS = 10_000
export const CALL_TIMEOUT_MS = 30_000
export const RECONNECT_INITIAL_MS = 1_000
export const RECONNECT_MAX_MS = 600_000

/**
 * A built-in MCP server declaration (S-07 R31, 〔2026-12-10〕): shipped with
 * the app, hosted in-process over an in-memory transport pair, never a user
 * record. Registered on the adapter by the composition root; the id doubles
 * as the connection's server id.
 */
export interface BuiltinServerDefinition {
  id: string
  name: string
  /** Called for every (re)connect with a fresh server-side end of an in-memory pair; must connect a server instance to it. */
  attach: (transport: Transport) => Promise<void>
}

/** English message of an unknown thrown value, safe to embed in a status. */
export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  return String(error)
}
