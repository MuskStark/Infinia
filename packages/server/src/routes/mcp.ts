import {
  CallMcpToolBodySchema,
  CreateMcpServerBodySchema,
  ReadMcpResourceBodySchema,
  ResolveAppApprovalBodySchema,
  UpdateMcpServerBodySchema,
  type AppApprovalResult,
  type CallMcpToolBody,
  type McpResourceReadResult,
  type McpServer,
  type McpServerList,
  type McpToolCallPending,
  type McpToolCallResult,
  type McpToolList,
  type ReadMcpResourceBody,
  type ResolveAppApprovalBody,
  type TestResult,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { invalidBody, parsePageQuery } from './helpers.js'
import type { PageQuery } from './helpers.js'

/**
 * MCP routes (S-15 路由表「MCP」, 9 routes; semantics in S-07 §HTTP 路由):
 * list, create (201 + background connect), patch (disable disconnects,
 * config changes reconnect), delete (204, disconnect first), the R19/R24
 * test probe (always 200 with `ok`), the R20 tools listing (502
 * `UPSTREAM_MCP_FAILED` when the upstream fails), the
 * tools/call route（〔2026-12-03 补〕, card MCP 收尾; 〔2026-12-10〕the R28
 * union — 202 with the pending ask, 200 with the result) plus the R28
 * app-approvals answer and the R29 App resource read (cards R6.4/R6.5). The
 * service arrives through this structural interface; the composition root
 * passes the agent's `McpServerService` (whose `McpPageQuery` accepts the
 * parsed `PageQuery`).
 */

export interface McpRoutesDeps {
  /** `GET /mcp/servers` — R5-paginated list with live status. */
  list(query: PageQuery): Promise<McpServerList>
  /** `POST /mcp/servers` — validated body; 201. */
  create(body: unknown): Promise<McpServer>
  /** `PATCH /mcp/servers/:id` — R18 side effects. */
  update(serverId: string, body: unknown): Promise<McpServer>
  /** `DELETE /mcp/servers/:id` — 204. */
  remove(serverId: string): Promise<void>
  /** `POST /mcp/servers/:id/test` — 200 + `ok`, never an HTTP error (R24). */
  test(serverId: string): Promise<TestResult>
  /** `GET /mcp/servers/:id/tools` — 502 `UPSTREAM_MCP_FAILED` on upstream failure. */
  tools(serverId: string, query: PageQuery): Promise<McpToolList>
  /**
   * `POST /mcp/servers/:id/tools/call`（〔2026-12-03 补〕; 〔2026-12-10〕R28)
   * — validated body; a `{ pending }` ask becomes HTTP 202, a `{ result }`
   * stays 200; coded failures map through the error handler (403/404/502).
   */
  call(
    serverId: string,
    body: CallMcpToolBody,
  ): Promise<{ result: McpToolCallResult } | { pending: McpToolCallPending }>
  /** `POST /mcp/servers/:id/resources/read` (R29) — validated `ui://` body. */
  readResource(serverId: string, body: ReadMcpResourceBody): Promise<McpResourceReadResult>
  /** `POST /mcp/app-approvals/:id` (R28) — the user's ask answer. */
  resolveAppApproval(approvalId: string, body: ResolveAppApprovalBody): Promise<AppApprovalResult>
}

export function registerMcpRoutes(app: FastifyInstance, deps: McpRoutesDeps): void {
  // GET /api/v1/mcp/servers — the service applies the R5 cursor/limit itself.
  app.get('/api/v1/mcp/servers', async (request) => {
    return deps.list(parsePageQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/mcp/servers — 201; strict body validation (R6).
  app.post('/api/v1/mcp/servers', async (request, reply) => {
    const parsed = CreateMcpServerBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    reply.code(201)
    return deps.create(parsed.data)
  })

  // PATCH /api/v1/mcp/servers/:id — 200; unknown id → 404 MCP_SERVER_NOT_FOUND
  // through the coded service error.
  app.patch('/api/v1/mcp/servers/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateMcpServerBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.update(id, parsed.data)
  })

  // DELETE /api/v1/mcp/servers/:id — 204 (disconnect first, R18).
  app.delete('/api/v1/mcp/servers/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.remove(id)
    return reply.code(204).send()
  })

  // POST /api/v1/mcp/servers/:id/test — R19/R24: always 200; verdict is `ok`.
  app.post('/api/v1/mcp/servers/:id/test', async (request) => {
    const { id } = request.params as { id: string }
    return deps.test(id)
  })

  // GET /api/v1/mcp/servers/:id/tools — R20; upstream failure → 502.
  app.get('/api/v1/mcp/servers/:id/tools', async (request) => {
    const { id } = request.params as { id: string }
    return deps.tools(id, parsePageQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/mcp/servers/:id/tools/call — 〔2026-12-03 补〕: strict body
  // validation (R6); unknown server/tool → 404, upstream failure/timeout →
  // 502, and a tool-level `isError:true` stays a 200 answer.
  // 〔2026-12-10〕(R28, card R6.5): the body now carries the optional
  // `sessionId`/`approvalId` App-forwarding fields verbatim; a `{pending}`
  // ask — registered, nothing executed — answers 202, a `{result}` stays 200.
  app.post('/api/v1/mcp/servers/:id/tools/call', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = CallMcpToolBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const outcome = await deps.call(id, parsed.data)
    if ('pending' in outcome) {
      reply.code(202)
      return outcome.pending
    }
    return outcome.result
  })

  // POST /api/v1/mcp/servers/:id/resources/read — R29 (〔2026-12-10〕): the
  // App HTML of one `ui://` resource; the uri grammar is the body schema, so
  // anything else (e.g. `file:///etc/passwd`) is 400 INVALID_BODY at `uri`.
  app.post('/api/v1/mcp/servers/:id/resources/read', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = ReadMcpResourceBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.readResource(id, parsed.data)
  })

  // POST /api/v1/mcp/app-approvals/:id — R28 (〔2026-12-10〕): the user's
  // answer to an App-initiated call's ask; unknown/expired → 404
  // APPROVAL_NOT_FOUND, already answered → 409 APPROVAL_CONFLICT.
  app.post('/api/v1/mcp/app-approvals/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = ResolveAppApprovalBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.resolveAppApproval(id, parsed.data)
  })
}
