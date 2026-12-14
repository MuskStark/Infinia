import type { JsonValue } from '@infinia/v2-protocol'

import { McpServiceError } from './types.js'
import type { McpRuntimePort } from './types.js'

/**
 * Route prologue and port-outcome mapping shared by the tools listing, the
 * `tools/call` routes and `readResource` (S-07 R20/R29, card R6.4 §5). Pure
 * helpers over the injected {@link McpRuntimePort} — no state of their own.
 */

/** R20: the tools/read routes' one connect attempt deadline. */
export const TOOLS_CONNECT_TIMEOUT_MS = 10_000

/** 2 MiB UTF-8 cap of a readable App HTML resource (R29). */
export const MCP_RESOURCE_MAX_BYTES = 2 * 1024 * 1024

/** The only MIME a readable App resource may carry (R29). */
export const MCP_APP_MIME = 'text/html;profile=mcp-app'

/**
 * The R20 prologue: connect once (10 s deadline) when the server is not
 * connected; a failed attempt answers `UPSTREAM_MCP_FAILED` without touching
 * the connection state machine (the background flow owns it, R20/E14).
 */
export async function ensureConnected(runtime: McpRuntimePort, serverId: string): Promise<void> {
  const status = await runtime.status(serverId)
  if (status.state === 'connected') return
  try {
    await runtime.connect(serverId, { timeoutMs: TOOLS_CONNECT_TIMEOUT_MS })
  } catch (error) {
    throw new McpServiceError(
      'UPSTREAM_MCP_FAILED',
      error instanceof Error && error.message !== '' ? error.message : 'connection failed',
    )
  }
}

/**
 * Narrows the port outcome onto the `CallToolResult` content blocks: arrays
 * pass verbatim, null/undefined yields an empty list, anything else becomes
 * one JSON text block.
 */
export function contentBlocksOf(output: JsonValue): JsonValue[] {
  if (Array.isArray(output)) return output
  if (output === null || output === undefined) return []
  return [{ type: 'text', text: JSON.stringify(output) }]
}

/**
 * Port error → `McpServiceError`, one-to-one (R29); the port's
 * `MCP_NOT_CONNECTED` (and any unexpected code) folds into the 502-shaped
 * `UPSTREAM_MCP_FAILED`, matching the R20 connect-failure semantics.
 */
export function throwForPortError(error: { code: string; message: string }): never {
  if (error.code === 'UPSTREAM_TIMEOUT') throw new McpServiceError('UPSTREAM_TIMEOUT', error.message)
  if (error.code === 'RESOURCE_NOT_FOUND') throw new McpServiceError('RESOURCE_NOT_FOUND', error.message)
  if (error.code === 'RESOURCE_UNSUPPORTED') throw new McpServiceError('RESOURCE_UNSUPPORTED', error.message)
  throw new McpServiceError('UPSTREAM_MCP_FAILED', error.message)
}

/** UTF-8 byte length of a resource text (R29's 2 MiB measure). */
export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length
}
