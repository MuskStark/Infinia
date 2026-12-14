import {
  RunListSchema,
  RunSchema,
  WorkflowListSchema,
  WorkflowSchema,
  WorkflowTemplateListSchema,
  type CreateWorkflowBody,
  type ResumeRunBody,
  type Run,
  type RunList,
  type StartRunBody,
  type UpdateWorkflowBody,
  type Workflow,
  type WorkflowDocument,
  type WorkflowList,
  type WorkflowTemplateList,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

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
  }
}

export type WorkflowsApi = ReturnType<typeof createWorkflowsApi>
