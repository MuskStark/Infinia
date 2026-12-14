import { z } from 'zod'

import { McpServerStates } from '../ports/mcp.js'
import { ListEnvelopeSchema, type ListEnvelope } from './common.js'
import { JsonValueSchema } from './workflow.js'

/**
 * MCP server and tool resources (S-15 资源字段表「McpServer / McpTool」,
 * S-07 对齐): `status` is the four-state connection enum from
 * `ports/mcp.ts` and `id` matches the projection grammar `^[a-z0-9-]{1,64}$`
 * (S-07 R10 — no underscores, so the `mcp__<serverId>__<tool>` tool names
 * stay well-formed). Transport-specific required fields (stdio → command,
 * http/sse → url) stay optional here; cross-field checks are route semantics
 * (S-07 R18), not schema shape.
 */

/** Grammar of an `McpServer` id (S-07 概念/R10). */
export const McpServerIdSchema = z.string().regex(/^[a-z0-9-]{1,64}$/)

/**
 * 〔2026-12-10 · S-07 R31〕`builtin` marks the in-process servers declared by
 * the composition root (never stored, always `connected`). It appears only in
 * responses — creating a server with it is a route-level 400 (R31).
 */
export const McpTransports = ['stdio', 'http', 'sse', 'builtin'] as const
export const McpTransportSchema = z.enum(McpTransports)
export type McpTransport = (typeof McpTransports)[number]

export const McpServerSchema = z.strictObject({
  id: McpServerIdSchema,
  name: z.string(),
  transport: McpTransportSchema,
  /** Required for stdio. */
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  /** Required for http/sse. */
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean(),
  /** Connection state (S-07 状态机). */
  status: z.enum(McpServerStates),
  lastError: z.string().optional(),
})
export type McpServer = z.infer<typeof McpServerSchema>

/** GET /mcp/servers — `{ items: McpServer[], nextCursor }`. */
export const McpServerListSchema = ListEnvelopeSchema(McpServerSchema)
export type McpServerList = ListEnvelope<McpServer>

export const McpToolSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  /** App binding (S-07 R22, 〔2026-12-10〕): `visibility` defaults to both. */
  ui: z
    .strictObject({
      resourceUri: z.string(),
      visibility: z.array(z.enum(['model', 'app'])).optional(),
    })
    .optional(),
})
export type McpTool = z.infer<typeof McpToolSchema>

/** GET /mcp/servers/:id/tools — `{ items: McpTool[], nextCursor }`. */
export const McpToolListSchema = ListEnvelopeSchema(McpToolSchema)
export type McpToolList = ListEnvelope<McpTool>

/** POST /mcp/servers body. */
export const CreateMcpServerBodySchema = z.strictObject({
  name: z.string(),
  transport: McpTransportSchema,
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
})
export type CreateMcpServerBody = z.infer<typeof CreateMcpServerBodySchema>

/** PATCH /mcp/servers/:id body. */
export const UpdateMcpServerBodySchema = z.strictObject({
  name: z.string().optional(),
  enabled: z.boolean().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
})
export type UpdateMcpServerBody = z.infer<typeof UpdateMcpServerBodySchema>

/**
 * POST /mcp/servers/:id/tools/call body（〔2026-12-03 补〕，card MCP 收尾;
 * 〔2026-12-10 · S-07 R28〕`sessionId`/`approvalId` mark the App-initiated
 * forwarding: `sessionId` switches the route to the session permission
 * decision, `approvalId` retries an allowed ask.〔2026-12-11 修订 · 卡
 * R8.5〕`null` means the tools-page App that belongs to no session (R28
 * 修订): it decides with the default facts; an ABSENT key stays the old
 * unchecked direct call.
 */
export const CallMcpToolBodySchema = z.strictObject({
  /** The MCP tool's original (pre-sanitising) name. */
  name: z.string().min(1),
  arguments: z.record(z.string(), JsonValueSchema).optional(),
  sessionId: z.string().min(1).nullable().optional(),
  approvalId: z.string().min(1).optional(),
})
export type CallMcpToolBody = z.infer<typeof CallMcpToolBodySchema>

/**
 * POST /mcp/servers/:id/tools/call response — the MCP `CallToolResult`
 * narrowed to `{content, isError}`（〔2026-12-03 补〕）: content blocks are
 * JSON values, `isError:true` marks a tool-level failure that is still a
 * 200 answer.〔2026-12-10 · S-07 R23〕the answer `_meta` rides verbatim as
 * `meta` when the upstream sent a JSON object there.
 */
export const McpToolCallResultSchema = z.strictObject({
  content: z.array(JsonValueSchema),
  isError: z.boolean(),
  meta: z.record(z.string(), JsonValueSchema).optional(),
})
export type McpToolCallResult = z.infer<typeof McpToolCallResultSchema>

/** POST /mcp/servers/:id/resources/read body (S-07 R29, 〔2026-12-10〕). */
export const ReadMcpResourceBodySchema = z.strictObject({
  uri: z.string().regex(/^ui:\/\/[A-Za-z0-9._~:/-]{1,512}$/),
})
export type ReadMcpResourceBody = z.infer<typeof ReadMcpResourceBodySchema>

/** POST /mcp/servers/:id/resources/read response (S-07 R29, 〔2026-12-10〕). */
export const McpResourceReadResultSchema = z.strictObject({
  uri: z.string(),
  mimeType: z.string(),
  text: z.string(),
  /** The content item's `_meta`, `{}` when the item carries none. */
  meta: z.record(z.string(), JsonValueSchema),
})
export type McpResourceReadResult = z.infer<typeof McpResourceReadResultSchema>

/**
 * POST /mcp/app-approvals/:id body (S-07 R28, 〔2026-12-10〕): the user's
 * answer to an App-initiated call's ask; `allow-once` releases exactly one
 * retry of the registered call, `deny` refuses it.
 */
export const ResolveAppApprovalBodySchema = z.strictObject({
  decision: z.enum(['allow-once', 'deny']),
})
export type ResolveAppApprovalBody = z.infer<typeof ResolveAppApprovalBodySchema>

/** POST /mcp/app-approvals/:id response (S-07 R28): the settled answer. */
export const AppApprovalResultSchema = z.strictObject({
  approvalId: z.string(),
  decision: z.enum(['allow-once', 'deny']),
})
export type AppApprovalResult = z.infer<typeof AppApprovalResultSchema>

/**
 * The HTTP 202 body of `tools/call` when the session permission verdict was
 * `ask` (S-07 R28/E22): the ask is registered (10-minute window) and nothing
 * executed; the retry carries the `approvalId` and the retry body.
 */
export const McpToolCallPendingSchema = z.strictObject({
  approvalId: z.string(),
  options: z.array(z.string()),
})
export type McpToolCallPending = z.infer<typeof McpToolCallPendingSchema>
