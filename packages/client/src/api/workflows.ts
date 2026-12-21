import {
  AssistEventSchema,
  ErrorEnvelopeSchema,
  RunListSchema,
  RunSchema,
  WorkflowListSchema,
  WorkflowSchema,
  WorkflowTemplateListSchema,
  WorkflowValidationSchema,
  type AssistEvent,
  type AssistRequest,
  type CreateWorkflowBody,
  type ResumeRunBody,
  type Run,
  type RunList,
  type StartRunBody,
  type UpdateWorkflowBody,
  type Workflow,
  type WorkflowDocument,
  type WorkflowGraph,
  type WorkflowList,
  type WorkflowTemplateList,
  type WorkflowValidation,
} from '@infinia/v2-protocol'

import { ApiError, INVALID_RESPONSE, NETWORK_FAILED } from './errors.js'
import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'
import { parseSseStream } from '../events/sse.js'

/**
 * Workflow, template and run routes (S-15 路由表「工作流」域 + the reviewer
 * additions `POST /runs/:id/resume` and the R21 import envelope). Graphs carry
 * the S-10 graph shape (`WorkflowGraphSchema`); run lifecycle lives in S-10
 * (R22), resume in S-11.
 */
type AttemptQuery = { query: string }

export function createWorkflowsApi(ctx: ApiContext) {
  const page = (params: PageParams): AttemptQuery => ({
    query: buildQuery({ cursor: params.cursor, limit: params.limit }),
  })

  return {
    /** GET /workflows. */
    listWorkflows(
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<WorkflowList> {
      return fetchResource(ctx, WorkflowListSchema, 'GET', '/api/v1/workflows', page(params), options.signal)
    },

    /** POST /workflows — 201; un compilable graph is 422 (R21). */
    createWorkflow(body: CreateWorkflowBody, options: RequestOptions = {}): Promise<Workflow> {
      return fetchResource(ctx, WorkflowSchema, 'POST', '/api/v1/workflows', { body }, options.signal)
    },

    /** GET /workflows/:id — also the export document (R21). */
    getWorkflow(id: string, options: RequestOptions = {}): Promise<Workflow> {
      return fetchResource(
        ctx,
        WorkflowSchema,
        'GET',
        `/api/v1/workflows/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** PUT /workflows/:id. */
    updateWorkflow(
      id: string,
      body: UpdateWorkflowBody,
      options: RequestOptions = {},
    ): Promise<Workflow> {
      return fetchResource(
        ctx,
        WorkflowSchema,
        'PUT',
        `/api/v1/workflows/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    deleteWorkflow(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/workflows/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** GET /workflows/templates. */
    listWorkflowTemplates(
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<WorkflowTemplateList> {
      return fetchResource(
        ctx,
        WorkflowTemplateListSchema,
        'GET',
        '/api/v1/workflows/templates',
        page(params),
        options.signal,
      )
    },

    /** POST /workflows/import — body is the exported `.ipk` document envelope (R21). */
    importWorkflow(document: WorkflowDocument, options: RequestOptions = {}): Promise<Workflow> {
      return fetchResource(ctx, WorkflowSchema, 'POST', '/api/v1/workflows/import', { body: document }, options.signal)
    },

    /**
     * POST /workflows/validate — the same validation the save routes answer
     * 422 with, reported as data (specs/http 路由表补记, ui-workflow R19):
     * `{valid, errors}` where each error carries its compile diagnostic code
     * and the offending `nodeId` when one exists. The workflow does not need
     * to exist; the route itself never answers 422.
     */
    validate(graph: WorkflowGraph, options: RequestOptions = {}): Promise<WorkflowValidation> {
      return fetchResource(ctx, WorkflowValidationSchema, 'POST', '/api/v1/workflows/validate', { body: { graph } }, options.signal)
    },

    /** POST /workflows/:id/runs — 202 accepted, runs async (R22). */
    startRun(
      workflowId: string,
      body: StartRunBody = {},
      options: RequestOptions = {},
    ): Promise<Run> {
      return fetchResource(
        ctx,
        RunSchema,
        'POST',
        `/api/v1/workflows/${encodeURIComponent(workflowId)}/runs`,
        { body },
        options.signal,
      )
    },

    /** GET /workflows/:id/runs. */
    listRuns(
      workflowId: string,
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<RunList> {
      return fetchResource(
        ctx,
        RunListSchema,
        'GET',
        `/api/v1/workflows/${encodeURIComponent(workflowId)}/runs`,
        page(params),
        options.signal,
      )
    },

    /** GET /runs/:id. */
    getRun(id: string, options: RequestOptions = {}): Promise<Run> {
      return fetchResource(ctx, RunSchema, 'GET', `/api/v1/runs/${encodeURIComponent(id)}`, {}, options.signal)
    },

    /** POST /runs/:id/cancel — 409 once the run finished (R22). */
    cancelRun(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(ctx, 'POST', `/api/v1/runs/${encodeURIComponent(id)}/cancel`, {}, options.signal)
    },

    /**
     * POST /runs/:id/resume — 202 with the new run inheriting completed step
     * outputs; only failed sources resume, otherwise 409 RESUME_CONFLICT
     * (S-11 R13/R14). Omitting `fromStepId` resumes from the failed step.
     */
    resumeRun(id: string, body: ResumeRunBody = {}, options: RequestOptions = {}): Promise<Run> {
      return fetchResource(
        ctx,
        RunSchema,
        'POST',
        `/api/v1/runs/${encodeURIComponent(id)}/resume`,
        { body },
        options.signal,
      )
    },

    /**
     * POST /workflows/assist — the AI 协作搭建 stream (ui-workflow R30〔2026-12-21
     * 重写〕): one copilot turn as a one-shot SSE stream of assist
     * events. The generator yields every parsed event in order and ends
     * after `assist.done` (or the typed `error` event — a mid-stream failure
     * cannot change the HTTP status, so it rides the stream). HTTP failures
     * throw `ApiError` before iteration; aborting the signal ends iteration.
     */
    assist(request: AssistRequest, options: RequestOptions = {}): AsyncGenerator<AssistEvent> {
      return streamAssistEvents(ctx, request, options.signal)
    },
  }
}

export type WorkflowsApi = ReturnType<typeof createWorkflowsApi>

/** Maps a non-ok assist answer onto `ApiError` (the shared envelope mapping). */
async function assistErrorOf(response: Response): Promise<ApiError> {
  const raw = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    parsed = undefined
  }
  if (parsed !== undefined) {
    const envelope = ErrorEnvelopeSchema.safeParse(parsed)
    if (envelope.success) {
      return new ApiError({
        status: response.status,
        code: envelope.data.error.code,
        message: envelope.data.error.message,
        details: envelope.data.error.details,
      })
    }
  }
  return new ApiError({
    status: response.status,
    code: INVALID_RESPONSE,
    message: 'error body was not a valid error envelope',
    details: raw,
  })
}

/**
 * The assist stream pump: one authenticated POST, then the SSE body folded
 * into `AssistEvent`s. Invalid frames are skipped (one bad frame never kills
 * the stream, as the event transport does); abort errors propagate
 * unchanged so callers can detect cancellation.
 */
async function* streamAssistEvents(
  ctx: ApiContext,
  request: AssistRequest,
  signal: AbortSignal | undefined,
): AsyncGenerator<AssistEvent> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (ctx.token !== '') headers.Authorization = `Bearer ${ctx.token}`
  const requestInit: RequestInit = { method: 'POST', headers, body: JSON.stringify(request) }
  if (signal !== undefined) requestInit.signal = signal
  const url = `${ctx.baseUrl.replace(/\/+$/, '')}/api/v1/workflows/assist`
  let response: Response
  try {
    response = await ctx.fetchImpl(url, requestInit)
  } catch (error) {
    if (signal?.aborted === true) throw error
    throw new ApiError({
      status: 0,
      code: NETWORK_FAILED,
      message: 'the request failed before a response arrived',
    })
  }
  if (response.status === 401) ctx.onUnauthorized?.()
  if (!response.ok) throw await assistErrorOf(response)
  if (response.body === null) {
    throw new ApiError({
      status: response.status,
      code: INVALID_RESPONSE,
      message: 'assist response has no body',
    })
  }
  for await (const message of parseSseStream(response.body)) {
    let raw: unknown
    try {
      raw = JSON.parse(message.data) as unknown
    } catch {
      continue
    }
    const parsed = AssistEventSchema.safeParse(raw)
    if (!parsed.success) continue
    yield parsed.data
    if (parsed.data.type === 'assist.done' || parsed.data.type === 'error') return
  }
}
