import {
  CreateWorkflowBodySchema,
  ImportWorkflowBodySchema,
  ResumeRunBodySchema,
  StartRunBodySchema,
  UpdateWorkflowBodySchema,
  ValidateWorkflowBodySchema,
  WorkflowDocumentSchema,
  WorkflowGraphSchema,
  type CreateWorkflowBody,
  type ImportWorkflowBody,
  type ResumeRunBody,
  type Run,
  type RunList,
  type StartRunBody,
  type UpdateWorkflowBody,
  type Workflow,
  type WorkflowGraph,
  type WorkflowList,
  type WorkflowTemplateList,
  type WorkflowValidation,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'
import { invalidBody, parsePageQuery } from './helpers.js'
import type { PageQuery } from './helpers.js'

/**
 * Workflow, template and run routes (S-15 路由表「工作流」域 + the reviewer
 * additions `POST /runs/:id/resume` and the R21 import envelope). Routes only
 * parse (protocol schemas), call the injected service and render; validation
 * and compilation live behind the seam, whose implementation card wires the
 * agent's workflow engine (S-10/S-11). Coded domain errors keep their string
 * `code`, which the global envelope handler maps onto the S-15 error table.
 */

/** One validation diagnostic (S-10 编译节): an entry of `details.errors[]`. */
export interface WorkflowDiagnostic {
  /** S-10 diagnostic code: `NO_START`, `CYCLE`, `UNKNOWN_TOOL`, `INPUT_REQUIRED`, … */
  code: string
  node?: string
  edge?: string
  tool?: string
  param?: string
  message?: string
}

/** Compilation/validation failure surfaced as 422 with `details.errors[]`. */
export interface WorkflowCompileFailure {
  ok: false
  errors: WorkflowDiagnostic[]
}

/** Union answered by every seam method that validates before persisting. */
export type WorkflowCompileResult<T> =
  | { ok: true; resource: T }
  | WorkflowCompileFailure

/**
 * The workflow domain's service seam. Facet-free flat methods mirroring the
 * routes; the implementation card backs them with the agent workflow engine
 * (S-10) and scheduler/run-resumer (S-11). Throwers use coded errors:
 * `WORKFLOW_NOT_FOUND` 404, `RUN_NOT_FOUND` 404, `RUN_FINISHED_CONFLICT` 409,
 * `RESUME_CONFLICT` 409, `BUDGET_EXHAUSTED` 429.
 */
export interface WorkflowRoutesDeps {
  /** `GET /workflows` — R5 pagination is applied by the service. */
  listWorkflows(query: PageQuery): Promise<WorkflowList>
  /** `POST /workflows` — compiles `graph` when present (S-15 路由表). */
  createWorkflow(body: CreateWorkflowBody): Promise<WorkflowCompileResult<Workflow>>
  /** `GET /workflows/:id` — the export document (R21). */
  getWorkflow(workflowId: string): Promise<Workflow>
  /** `PUT /workflows/:id` — replaces name/graph, recompiles. */
  updateWorkflow(workflowId: string, body: UpdateWorkflowBody): Promise<WorkflowCompileResult<Workflow>>
  /** `DELETE /workflows/:id` — 204; schedules keep firing with audit errors (S-11 R16). */
  deleteWorkflow(workflowId: string): Promise<void>
  /** `GET /workflows/templates`. */
  listWorkflowTemplates(query: PageQuery): Promise<WorkflowTemplateList>
  /** `POST /workflows/import` — receives the `{name, graph}` subset after the envelope gate (R21). */
  importWorkflow(body: ImportWorkflowBody): Promise<WorkflowCompileResult<Workflow>>
  /**
   * `POST /workflows/validate` (specs/http 路由表补记, ui-workflow R19; card
   * W2) — the same validation the save routes answer 422 with, reported as
   * data: `{valid, errors:[{code, message, nodeId?}]}`. The workflow does not
   * need to exist and the route itself never answers 422.
   */
  validateWorkflow(graph: WorkflowGraph): Promise<WorkflowValidation>
  /**
   * `POST /workflows/:id/runs` — accepted asynchronously (202, R22). Validates
   * the start input against the `start` fields (S-10 E18 → compile failure)
   * and runs the budget check (S-10 R20).
   */
  startRun(workflowId: string, body: StartRunBody): Promise<WorkflowCompileResult<Run>>
  /** `GET /workflows/:id/runs` — sorted by `startedAt` descending. */
  listRuns(workflowId: string, query: PageQuery): Promise<RunList>
  /** `GET /runs/:id`. */
  getRun(runId: string): Promise<Run>
  /** `POST /runs/:id/cancel` — 204; a finished run throws `RUN_FINISHED_CONFLICT` (R22). */
  cancelRun(runId: string): Promise<void>
  /**
   * `POST /runs/:id/resume` — accepted asynchronously (202): inherits
   * workflowId/input/sandbox and completed step outputs from the failed source
   * run (S-11 R13). Only failed sources resume; anything else throws
   * `RESUME_CONFLICT` (S-11 E10), an unknown `fromStepId` too (S-11 R14).
   */
  resumeRun(runId: string, body: ResumeRunBody): Promise<Run>
}

/** Only the version-1 `.ipk` envelope is accepted (S-10 文档格式, R18). */
const DOCUMENT_KIND = 'infinia-workflow'
const DOCUMENT_VERSION = 1

function compileFailure(failure: WorkflowCompileFailure): ApiError {
  return new ApiError({
    code: 'UNPROCESSABLE_WORKFLOW_INVALID',
    message: 'workflow graph failed validation or compilation',
    details: { errors: failure.errors },
  })
}

function unwrapWorkflow(result: WorkflowCompileResult<Workflow>): Workflow {
  if (result.ok) return result.resource
  throw compileFailure(result)
}

/**
 * R21 envelope gate: the import body is the exported `.ipk` document. A body
 * that is not a JSON object fails the schema (400 `INVALID_BODY`); a JSON
 * object with a foreign `kind`/`specVersion` (or missing either) is 422
 * `UNPROCESSABLE_WORKFLOW_INVALID` (S-10 R18) — which is why the document
 * schema stays lenient about those two fields. A v1 document whose `graph`
 * misses the S-10 shape is answered here with the first compile diagnostic
 * class (`NO_START`, S-10 R1「缺字段或类型不符」) instead of reaching the
 * compiler, which only sees shape-valid graphs.
 */
function parseImportDocument(raw: unknown): ImportWorkflowBody {
  const parsed = WorkflowDocumentSchema.safeParse(raw)
  if (!parsed.success) throw invalidBody(parsed.error)
  if (parsed.data.kind !== DOCUMENT_KIND || parsed.data.specVersion !== DOCUMENT_VERSION) {
    throw new ApiError({
      code: 'UNPROCESSABLE_WORKFLOW_INVALID',
      message: 'workflow document kind or specVersion is not supported',
    })
  }
  const graph = WorkflowGraphSchema.safeParse(parsed.data.graph)
  if (!graph.success) {
    throw new ApiError({
      code: 'UNPROCESSABLE_WORKFLOW_INVALID',
      message: 'workflow graph failed validation or compilation',
      details: {
        errors: [
          {
            code: 'NO_START',
            message: 'graph must be a `{ nodes, edges }` object of typed nodes (S-10 图模型)',
          },
        ],
      },
    })
  }
  return { name: parsed.data.name, graph: graph.data }
}

export function registerWorkflowRoutes(app: FastifyInstance, deps: WorkflowRoutesDeps): void {
  // GET /api/v1/workflows.
  app.get('/api/v1/workflows', async (request) => deps.listWorkflows(parsePageQuery(request.query as Record<string, unknown>)))

  // POST /api/v1/workflows — 201; uncompilable graph → 422 with diagnostics.
  app.post('/api/v1/workflows', async (request, reply) => {
    const parsed = CreateWorkflowBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return reply.code(201).send(unwrapWorkflow(await deps.createWorkflow(parsed.data)))
  })

  // GET /api/v1/workflows/templates — registered before the `:id` routes.
  app.get('/api/v1/workflows/templates', async (request) =>
    deps.listWorkflowTemplates(parsePageQuery(request.query as Record<string, unknown>)),
  )

  // POST /api/v1/workflows/import — the R21 document envelope gate, then 201.
  app.post('/api/v1/workflows/import', async (request, reply) => {
    const body = parseImportDocument(request.body)
    return reply.code(201).send(unwrapWorkflow(await deps.importWorkflow(body)))
  })

  // POST /api/v1/workflows/validate — the save-path validation as data
  // (ui-workflow R19): 200 {valid, errors}, never 422; the workflow need not exist.
  app.post('/api/v1/workflows/validate', async (request) => {
    const parsed = ValidateWorkflowBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.validateWorkflow(parsed.data.graph)
  })

  // GET /api/v1/workflows/:id — the export document (R21).
  app.get('/api/v1/workflows/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.getWorkflow(id)
  })

  // PUT /api/v1/workflows/:id.
  app.put('/api/v1/workflows/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateWorkflowBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return unwrapWorkflow(await deps.updateWorkflow(id, parsed.data))
  })

  // DELETE /api/v1/workflows/:id — 204.
  app.delete('/api/v1/workflows/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.deleteWorkflow(id)
    return reply.code(204).send()
  })

  // POST /api/v1/workflows/:id/runs — 202 accepted (R22); input validation
  // failures surface as 422 with `details.errors[]` (S-10 E18).
  app.post('/api/v1/workflows/:id/runs', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = StartRunBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const result = await deps.startRun(id, parsed.data)
    if (!result.ok) throw compileFailure(result)
    return reply.code(202).send(result.resource)
  })

  // GET /api/v1/workflows/:id/runs — newest first (`startedAt` descending).
  app.get('/api/v1/workflows/:id/runs', async (request) => {
    const { id } = request.params as { id: string }
    return deps.listRuns(id, parsePageQuery(request.query as Record<string, unknown>))
  })

  // GET /api/v1/runs/:id.
  app.get('/api/v1/runs/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.getRun(id)
  })

  // POST /api/v1/runs/:id/cancel — 204; finished run → 409 RUN_FINISHED_CONFLICT.
  app.post('/api/v1/runs/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.cancelRun(id)
    return reply.code(204).send()
  })

  // POST /api/v1/runs/:id/resume — 202; failed sources only (S-11 R13/R14).
  app.post('/api/v1/runs/:id/resume', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = ResumeRunBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return reply.code(202).send(await deps.resumeRun(id, parsed.data))
  })
}
