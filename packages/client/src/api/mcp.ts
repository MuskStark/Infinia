import {
  AppApprovalResultSchema,
  type AppApprovalResult,
  McpResourceReadResultSchema,
  McpServerListSchema,
  McpServerSchema,
  McpToolCallPendingSchema,
  McpToolCallResultSchema,
  McpToolListSchema,
  TestResultSchema,
  type CallMcpToolBody,
  type CreateMcpServerBody,
  type JsonValue,
  type McpResourceReadResult,
  type McpServer,
  type McpServerList,
  type McpToolCallResult,
  type McpToolList,
  type TestResult,
  type UpdateMcpServerBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchResourceOrPending,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * MCP server routes (S-15 路由表「MCP」域, 9 routes). Tests answer 200 with an
 * ok field (R24); tool listing can answer 502 UPSTREAM_MCP_FAILED; the
 * 〔2026-12-10〕App additions (card R6.5) add the R29 resource read, the R28
 * App-forwarded call (202 ask / 200 result) and the app-approvals answer.
 */

/** Body of {@link McpApi.callToolFromApp} (R28): the App-forwarded call. */
export interface McpAppCallBody {
  name: string
  arguments?: Record<string, JsonValue>
  /** 〔2026-12-11 修订 · 卡 R8.5〕`null` = the tools-page App (no session). */
  sessionId: string | null
  approvalId?: string
  /** Forwarded to the injected fetch as the request's abort signal. */
  signal?: AbortSignal
}

export function createMcpApi(ctx: ApiContext) {
  return {
    /** GET /mcp/servers. */
    listMcpServers(params: PageParams = {}, options: RequestOptions = {}): Promise<McpServerList> {
      return fetchResource(
        ctx,
        McpServerListSchema,
        'GET',
        '/api/v1/mcp/servers',
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },

    /** POST /mcp/servers — 201. */
    createMcpServer(body: CreateMcpServerBody, options: RequestOptions = {}): Promise<McpServer> {
      return fetchResource(ctx, McpServerSchema, 'POST', '/api/v1/mcp/servers', { body }, options.signal)
    },

    /** PATCH /mcp/servers/:id. */
    updateMcpServer(
      id: string,
      body: UpdateMcpServerBody,
      options: RequestOptions = {},
    ): Promise<McpServer> {
      return fetchResource(
        ctx,
        McpServerSchema,
        'PATCH',
        `/api/v1/mcp/servers/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    deleteMcpServer(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/mcp/servers/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** POST /mcp/servers/:id/test — 200 + ok field even on failure (R24). */
    testMcpServer(id: string, options: RequestOptions = {}): Promise<TestResult> {
      return fetchResource(
        ctx,
        TestResultSchema,
        'POST',
        `/api/v1/mcp/servers/${encodeURIComponent(id)}/test`,
        {},
        options.signal,
      )
    },

    /** GET /mcp/servers/:id/tools — 502 when the server is unreachable. */
    listMcpTools(
      id: string,
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<McpToolList> {
      return fetchResource(
        ctx,
        McpToolListSchema,
        'GET',
        `/api/v1/mcp/servers/${encodeURIComponent(id)}/tools`,
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },

    /**
     * POST /mcp/servers/:id/tools/call（〔2026-12-03 补〕) — the narrowed
     * CallToolResult; `isError:true` rides a 200, unknown server/tool are 404
     * and upstream failures/timeouts 502.
     */
    callMcpTool(
      id: string,
      body: CallMcpToolBody,
      options: RequestOptions = {},
    ): Promise<McpToolCallResult> {
      return fetchResource(
        ctx,
        McpToolCallResultSchema,
        'POST',
        `/api/v1/mcp/servers/${encodeURIComponent(id)}/tools/call`,
        { body },
        options.signal,
      )
    },

    /** POST /mcp/servers/:id/resources/read (R29) — one `ui://` App resource. */
    readResource(
      serverId: string,
      uri: string,
      options: RequestOptions = {},
    ): Promise<McpResourceReadResult> {
      return fetchResource(
        ctx,
        McpResourceReadResultSchema,
        'POST',
        `/api/v1/mcp/servers/${encodeURIComponent(serverId)}/resources/read`,
        { body: { uri } },
        options.signal,
      )
    },

    /**
     * POST /mcp/servers/:id/tools/call with the R28 App-forwarding fields
     * (card R6.5): a 202 ask becomes `{kind:'pending'}`, a 200 result
     * `{kind:'result'}`; 403/404/409 propagate as coded ApiErrors.
     */
    async callToolFromApp(
      serverId: string,
      body: McpAppCallBody,
    ): Promise<
      { kind: 'result'; result: McpToolCallResult } | { kind: 'pending'; approvalId: string; options: string[] }
    > {
      const { signal, ...call } = body
      const outcome = await fetchResourceOrPending(
        ctx,
        McpToolCallResultSchema,
        { status: 202, schema: McpToolCallPendingSchema },
        'POST',
        `/api/v1/mcp/servers/${encodeURIComponent(serverId)}/tools/call`,
        { body: call },
        signal,
      )
      if ('approvalId' in outcome) {
        return { kind: 'pending', approvalId: outcome.approvalId, options: outcome.options }
      }
      return { kind: 'result', result: outcome }
    },

    /** POST /mcp/app-approvals/:id (R28) — the user's answer to an ask. */
    resolveAppApproval(
      approvalId: string,
      decision: 'allow-once' | 'deny',
      options: RequestOptions = {},
    ): Promise<AppApprovalResult> {
      return fetchResource(
        ctx,
        AppApprovalResultSchema,
        'POST',
        `/api/v1/mcp/app-approvals/${encodeURIComponent(approvalId)}`,
        { body: { decision } },
        options.signal,
      )
    },
  }
}

export type McpApi = ReturnType<typeof createMcpApi>
