/// <reference types="node" />

import { z } from 'zod'

import { ToolErrorSchema } from '../events.js'
import { JsonValueSchema, type JsonValue } from '../http/workflow.js'

/**
 * Model Context Protocol port (plan §2.1 adapters/src/mcp). Server records and
 * transports live in the adapters layer; the core only sees this lifecycle.
 * `serverId` is the McpServer resource id (S-15).
 */

export const McpServerStates = ['disconnected', 'connecting', 'connected', 'failed'] as const
export type McpServerState = (typeof McpServerStates)[number]

/** A callable tool exposed by a connected server; `inputSchema` is JSON Schema (object form). */
export const McpToolSpecSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), JsonValueSchema),
})
export type McpToolSpec = z.infer<typeof McpToolSpecSchema>

/**
 * Normalized tool outcome: JSON output, or a `{code,message}` error. The
 * success branch may carry the answer's `_meta` verbatim as `meta` (S-07 R23,
 * 〔2026-12-10〕: present only when the upstream answered with a JSON object
 * there; never trimmed, never rewritten, not part of the model context).
 */
export const McpToolResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    output: JsonValueSchema,
    meta: z.record(z.string(), JsonValueSchema).optional(),
  }),
  z.strictObject({ ok: z.literal(false), error: ToolErrorSchema }),
])
export type McpToolResult = z.infer<typeof McpToolResultSchema>

/**
 * `readResource` outcome (S-07 R29, 〔2026-12-10〕): the first matching HTML
 * content item of a `resources/read` answer, or a `{code,message}` error.
 * `meta` is the content item's `_meta` (`{}` when absent).
 */
export const McpReadResourceResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    uri: z.string(),
    mimeType: z.string(),
    text: z.string(),
    meta: z.record(z.string(), JsonValueSchema),
  }),
  z.strictObject({ ok: z.literal(false), error: ToolErrorSchema }),
])
export type McpReadResourceResult = z.infer<typeof McpReadResourceResultSchema>

export const McpStatusSchema = z.strictObject({
  state: z.enum(McpServerStates),
  /** Present when `state` is `'failed'` (last error) or for transports with detail. */
  detail: z.string().optional(),
})
export type McpStatus = z.infer<typeof McpStatusSchema>

export interface McpOperationOptions {
  timeoutMs?: number
  signal?: AbortSignal
  /**
   * The session the call belongs to (specs/mcp R32a). Built-in servers resolve
   * their workspace root from it; it never rides a request to an external server.
   */
  sessionId?: string
}

/**
 * The MCP port. Implementations must fail closed: when the deadline passes or
 * `signal` aborts, `callTool` resolves
 * `{ ok: false, error: { code: 'UPSTREAM_TIMEOUT' | 'UPSTREAM_CANCELLED', message } }`
 * rather than throwing. Calling tools on a server that is not `connected`
 * resolves `{ ok: false, error: { code: 'MCP_NOT_CONNECTED', message } }`.
 */
export interface McpPort {
  /** Open the connection; must honor `options.timeoutMs` and `options.signal`. */
  connect(serverId: string, options?: McpOperationOptions): Promise<void>

  /** Tools of a connected server; unknown or disconnected servers list as `[]`. */
  listTools(serverId: string): Promise<McpToolSpec[]>

  /** Invoke one tool; must honor `options.timeoutMs` and `options.signal`. */
  callTool(
    serverId: string,
    tool: string,
    args: JsonValue,
    options?: McpOperationOptions,
  ): Promise<McpToolResult>

  /**
   * Read one App UI resource (S-07 R29, 〔2026-12-10〕): sends `resources/read`
   * to a connected server; only `ui://` URIs are meaningful (the App HTML
   * resources of the MCP Apps extension). Resolves — never throws — with
   * `RESOURCE_NOT_FOUND` when the server declares no `resources` capability,
   * answers a JSON-RPC error for the URI, or returns no matching content
   * item; `RESOURCE_UNSUPPORTED` when the item is `blob` content or its MIME
   * type is not `text/html`; `UPSTREAM_MCP_FAILED` when the answer is not a
   * valid `resources/read` result; `UPSTREAM_TIMEOUT` / `UPSTREAM_CANCELLED`
   * at the deadline or on abort; `MCP_NOT_CONNECTED` when the server is not
   * connected. On success `meta` is the content item's `_meta` (an empty
   * object when the item carries none).
   */
  readResource(
    serverId: string,
    uri: string,
    options?: McpOperationOptions,
  ): Promise<McpReadResourceResult>

  /** Close the connection; idempotent. */
  disconnect(serverId: string): Promise<void>

  /** Last known state of a server; unknown servers report `disconnected`. */
  status(serverId: string): Promise<McpStatus>
}
