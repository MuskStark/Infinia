import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type {
  CreateWorkflowBody,
  ImportWorkflowBody,
  Run,
  RunList,
  StartRunBody,
  UpdateWorkflowBody,
  Workflow,
  WorkflowList,
  WorkflowTemplateList,
} from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerWorkflowRoutes } from './workflows.js'
import type { PageQuery } from './helpers.js'
import type { WorkflowCompileResult, WorkflowDiagnostic, WorkflowRoutesDeps } from './workflows.js'
import { GRAPH, TEMPLATE_LIST, run, validGraph, workflow } from './workflow-test-support.js'

/**
 * S-15 route contract for the workflow domain plus the reviewer additions
 * (`POST /runs/:id/resume`, R21 import envelope): one positive and one
 * negative example per route, the three import errors (not JSON → 400,
 * version mismatch → 422, unknown tool → 422 with `UNKNOWN_TOOL`) and the
 * `details.errors[]` shape of 422 UNPROCESSABLE_WORKFLOW_INVALID.
 */

interface FakeState {
  workflows: Workflow[]
  runs: Run[]
  templates: WorkflowTemplateList
  /** Queued coded error for the next call that throws. */
  failWith: { code: string; message: string } | null
  /** When set, create/update/import/startRun answer with this compile failure. */
  compileErrors: WorkflowDiagnostic[] | null
  lastStartBody: StartRunBody | undefined
  lastImportBody: ImportWorkflowBody | undefined
}

function compileResult<T>(state: FakeState, resource: T): WorkflowCompileResult<T> {
  if (state.compileErrors === null) return { ok: true, resource }
  const errors = state.compileErrors
  state.compileErrors = null
  return { ok: false, errors }
}

function throwIfFailed(state: FakeState): void {
  if (state.failWith === null) return
  const failure = state.failWith
  state.failWith = null
  throw Object.assign(new Error(failure.message), { code: failure.code })
}

function fakeDeps(state: FakeState): WorkflowRoutesDeps {
  return {
    listWorkflows: async (query: PageQuery): Promise<WorkflowList> => {
      const start = query.cursor === undefined ? 0 : state.workflows.findIndex((w) => w.id === query.cursor) + 1
      const page = state.workflows.slice(start, start + query.limit)
      const last = page[page.length - 1]
      return {
        items: page,
        nextCursor: start + query.limit < state.workflows.length && last !== undefined ? last.id : null,
      }
    },
    createWorkflow: async (body: CreateWorkflowBody) => {
      const created: Workflow = {
        id: `w_${state.workflows.length + 1}`,
        name: body.name,
        graph: body.graph ?? validGraph(),
        createdAt: '2026-12-03T08:00:00Z',
        updatedAt: '2026-12-03T08:00:00Z',
      }
      const outcome = compileResult(state, created)
      if (outcome.ok) state.workflows.push(outcome.resource)
      return outcome
    },
    getWorkflow: async (workflowId: string) => {
      throwIfFailed(state)
      const found = state.workflows.find((w) => w.id === workflowId)
      if (found === undefined) {
        throw Object.assign(new Error(`workflow '${workflowId}' does not exist`), { code: 'WORKFLOW_NOT_FOUND' })
      }
      return found
    },
    updateWorkflow: async (workflowId: string, body: UpdateWorkflowBody) => {
      throwIfFailed(state)
      const found = state.workflows.find((w) => w.id === workflowId)
      if (found === undefined) {
        throw Object.assign(new Error(`workflow '${workflowId}' does not exist`), { code: 'WORKFLOW_NOT_FOUND' })
      }
      const updated: Workflow = { ...found, name: body.name, graph: body.graph, updatedAt: '2026-12-03T09:00:00Z' }
      const outcome = compileResult(state, updated)
      if (outcome.ok) {
        found.name = outcome.resource.name
        found.graph = outcome.resource.graph
        found.updatedAt = outcome.resource.updatedAt
      }
      return outcome
    },
    deleteWorkflow: async (workflowId: string) => {
      throwIfFailed(state)
      const index = state.workflows.findIndex((w) => w.id === workflowId)
      if (index === -1) {
        throw Object.assign(new Error(`workflow '${workflowId}' does not exist`), { code: 'WORKFLOW_NOT_FOUND' })
      }
      state.workflows.splice(index, 1)
    },
    listWorkflowTemplates: async (): Promise<WorkflowTemplateList> => state.templates,
    importWorkflow: async (body: ImportWorkflowBody) => {
      state.lastImportBody = body
      const created: Workflow = { id: 'w_new', name: body.name, graph: body.graph, createdAt: '2026-12-03T08:00:00Z', updatedAt: '2026-12-03T08:00:00Z' }
      return compileResult(state, created)
    },
    startRun: async (workflowId: string, body: StartRunBody) => {
      throwIfFailed(state)
      state.lastStartBody = body
      const started = run('r_new', { workflowId, ...(body.sandbox === undefined ? {} : { sandbox: body.sandbox }) })
      return compileResult(state, started)
    },
    listRuns: async (workflowId: string, query: PageQuery): Promise<RunList> => {
      throwIfFailed(state)
      const mine = state.runs.filter((r) => r.workflowId === workflowId)
      const start = query.cursor === undefined ? 0 : mine.findIndex((r) => r.id === query.cursor) + 1
      const page = mine.slice(start, start + query.limit)
      const last = page[page.length - 1]
      return {
        items: page,
        nextCursor: start + query.limit < mine.length && last !== undefined ? last.id : null,
      }
    },
    getRun: async (runId: string) => {
      throwIfFailed(state)
      const found = state.runs.find((r) => r.id === runId)
      if (found === undefined) {
        throw Object.assign(new Error(`run '${runId}' does not exist`), { code: 'RUN_NOT_FOUND' })
      }
      return found
    },
    cancelRun: async (runId: string) => {
      throwIfFailed(state)
      const found = state.runs.find((r) => r.id === runId)
      if (found === undefined) {
        throw Object.assign(new Error(`run '${runId}' does not exist`), { code: 'RUN_NOT_FOUND' })
      }
      found.status = 'cancelled'
      found.finishedAt = '2026-12-01T08:01:00Z'
    },
    resumeRun: async (runId: string, body) => {
      throwIfFailed(state)
      const source = state.runs.find((r) => r.id === runId)
      if (source === undefined) {
        throw Object.assign(new Error(`run '${runId}' does not exist`), { code: 'RUN_NOT_FOUND' })
      }
      if (source.status !== 'failed' || (body.fromStepId !== undefined && body.fromStepId === 'ghost')) {
        throw Object.assign(new Error(`run '${runId}' cannot be resumed`), { code: 'RESUME_CONFLICT' })
      }
      const resumed = run('r_resumed', {
        status: 'running',
        trigger: 'manual',
        resumedFrom: source.id,
        startedAt: '2026-12-01T09:00:00Z',
      })
      state.runs.push(resumed)
      return resumed
    },
  }
}

function appWith(state: FakeState): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerWorkflowRoutes(app, fakeDeps(state))
  return app
}

function seedState(): FakeState {
  return {
    workflows: [workflow()],
    runs: [run('r_1'), run('r_2', { status: 'failed', startedAt: '2026-12-01T07:00:00Z' })],
    templates: TEMPLATE_LIST,
    failWith: null,
    compileErrors: null,
    lastStartBody: undefined,
    lastImportBody: undefined,
  }
}

describe('workflow routes (S-15 工作流 + resume 增补)', () => {
  it('GET /api/v1/workflows lists workflows with pagination fields', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/workflows' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as WorkflowList
    expect(body.items[0]?.id).toBe('w_1')
    expect(body.items[0]?.description).toBe('每周生成周报')
    expect(body.nextCursor).toBeNull()
  })

  it('GET with a malformed limit answers 400 INVALID_QUERY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/workflows?limit=many' })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })

  it('POST /api/v1/workflows creates a workflow with 201', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: '新工作流', graph: GRAPH } })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ id: 'w_2', name: '新工作流' })
    expect(state.workflows).toHaveLength(2)
  })

  it('POST with a missing name answers 400 INVALID_BODY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { graph: GRAPH } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'name' } } })
  })

  it('POST with an uncompilable graph answers 422 with details.errors[] (S-10 E14)', async () => {
    const state = seedState()
    state.compileErrors = [
      { code: 'CYCLE', edge: 'a→b', message: 'graph contains a cycle' },
      { code: 'UNKNOWN_TOOL', node: 'n2', tool: 'ghost-tool' },
    ]
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'x', graph: GRAPH } })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toEqual({
      error: {
        code: 'UNPROCESSABLE_WORKFLOW_INVALID',
        message: expect.any(String),
        details: {
          errors: [
            { code: 'CYCLE', edge: 'a→b', message: 'graph contains a cycle' },
            { code: 'UNKNOWN_TOOL', node: 'n2', tool: 'ghost-tool' },
          ],
        },
      },
    })
    expect(state.workflows).toHaveLength(1)
  })

  it('GET /api/v1/workflows/:id returns the workflow (export document, R21); unknown id → 404', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/w_1' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as Workflow).id).toBe('w_1')
    const missing = await app.inject({ method: 'GET', url: '/api/v1/workflows/w_missing' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'WORKFLOW_NOT_FOUND' } })
  })

  it('PUT /api/v1/workflows/:id updates; an invalid body answers 400 INVALID_BODY', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'PUT', url: '/api/v1/workflows/w_1', payload: { name: 'v2', graph: GRAPH } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ id: 'w_1', name: 'v2' })
    expect(state.workflows[0]?.name).toBe('v2')
    const bad = await app.inject({ method: 'PUT', url: '/api/v1/workflows/w_1', payload: { name: 'v2' } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })

  it('DELETE /api/v1/workflows/:id removes with 204; unknown id → 404 WORKFLOW_NOT_FOUND', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/workflows/w_1' })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    expect(state.workflows).toHaveLength(0)
    const missing = await app.inject({ method: 'DELETE', url: '/api/v1/workflows/w_missing' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'WORKFLOW_NOT_FOUND' } })
  })

  it('GET /api/v1/workflows/templates lists templates; malformed cursor → 400 INVALID_QUERY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/templates' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as WorkflowTemplateList).items[0]?.id).toBe('tpl_1')
    const bad = await app.inject({ method: 'GET', url: '/api/v1/workflows/templates?cursor=' })
    expect(bad.statusCode).toBe(400)
    expect(bad.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })

  it('POST /api/v1/workflows/import imports a version-1 document with 201', async () => {
    const state = seedState()
    const app = appWith(state)
    const document = { kind: 'infinia-workflow', specVersion: 1, name: '导入的工作流', graph: GRAPH }
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows/import', payload: document })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ id: 'w_new', name: '导入的工作流' })
    // The service receives the `{name, graph}` subset (S-15 路由表, ui-workflow E5).
    expect(state.lastImportBody).toEqual({ name: '导入的工作流', graph: GRAPH })
  })

  it('import with a body that is not a JSON object answers 400 INVALID_BODY (R6)', async () => {
    const app = appWith(seedState())
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/import',
      payload: [1, 2],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })

  it('import with a mismatched specVersion answers 422 UNPROCESSABLE_WORKFLOW_INVALID (S-10 R18)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/import',
      payload: { kind: 'infinia-workflow', specVersion: 2, name: 'x', graph: GRAPH },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: 'UNPROCESSABLE_WORKFLOW_INVALID' } })
    expect(state.lastImportBody).toBeUndefined()
  })

  it('import with a v1 document whose graph misses the S-10 shape answers 422, not 400 (S-10 R1)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/import',
      payload: { kind: 'infinia-workflow', specVersion: 1, name: 'x', graph: { nodes: [{ id: 'n1' }], edges: [] } },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({
      error: {
        code: 'UNPROCESSABLE_WORKFLOW_INVALID',
        details: { errors: [{ code: 'NO_START' }] },
      },
    })
    expect(state.lastImportBody).toBeUndefined()
  })

  it('import referencing an unknown tool answers 422 with UNKNOWN_TOOL in details.errors[] (ui-workflow E5)', async () => {
    const state = seedState()
    state.compileErrors = [{ code: 'UNKNOWN_TOOL', tool: 'ghost-tool', node: 'n2' }]
    const app = appWith(state)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/import',
      payload: { kind: 'infinia-workflow', specVersion: 1, name: 'x', graph: GRAPH },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({
      error: { code: 'UNPROCESSABLE_WORKFLOW_INVALID', details: { errors: [{ code: 'UNKNOWN_TOOL', tool: 'ghost-tool' }] } },
    })
    expect(state.workflows).toHaveLength(1)
  })

  it('POST /api/v1/workflows/:id/runs accepts a run with 202 and forwards the body (R22)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/workflows/w_1/runs',
      payload: { input: { topic: '周报' }, sandbox: 'read-only' },
    })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toMatchObject({ id: 'r_new', status: 'running', sandbox: 'read-only', trigger: 'manual' })
    expect(state.lastStartBody).toEqual({ input: { topic: '周报' }, sandbox: 'read-only' })
  })

  it('POST runs with an invalid sandbox answers 400 INVALID_BODY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows/w_1/runs', payload: { sandbox: 'unrestricted' } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'sandbox' } } })
  })

  it('POST runs errors: unknown workflow → 404, exhausted budget → 429 (E21)', async () => {
    const state = seedState()
    state.failWith = { code: 'WORKFLOW_NOT_FOUND', message: 'workflow missing' }
    const app = appWith(state)
    const missing = await app.inject({ method: 'POST', url: '/api/v1/workflows/w_missing/runs', payload: {} })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'WORKFLOW_NOT_FOUND' } })
    state.failWith = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    const budget = await app.inject({ method: 'POST', url: '/api/v1/workflows/w_1/runs', payload: {} })
    expect(budget.statusCode).toBe(429)
    expect(budget.json()).toMatchObject({ error: { code: 'BUDGET_EXHAUSTED' } })
  })

  it('POST runs with a missing required input answers 422 with details.errors[] (S-10 E18)', async () => {
    const state = seedState()
    state.compileErrors = [{ code: 'INPUT_REQUIRED', node: 'start', param: 'path' }]
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows/w_1/runs', payload: { input: {} } })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({
      error: { code: 'UNPROCESSABLE_WORKFLOW_INVALID', details: { errors: [{ code: 'INPUT_REQUIRED', node: 'start', param: 'path' }] } },
    })
  })

  it('GET /api/v1/workflows/:id/runs lists runs newest-first (startedAt 降序); unknown workflow → 404', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'GET', url: '/api/v1/workflows/w_1/runs' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as RunList
    // The service pre-sorts by startedAt descending (R22); the route passes it through.
    expect(body.items.map((item) => item.id)).toEqual(['r_1', 'r_2'])
    expect(body.nextCursor).toBeNull()
    state.failWith = { code: 'WORKFLOW_NOT_FOUND', message: 'workflow missing' }
    const missing = await app.inject({ method: 'GET', url: '/api/v1/workflows/w_missing/runs' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'WORKFLOW_NOT_FOUND' } })
  })

  it('GET /api/v1/runs/:id returns the run with its trigger fields; unknown id → 404', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/runs/r_1' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ id: 'r_1', trigger: 'manual', sandbox: 'workspace-write' })
    const missing = await app.inject({ method: 'GET', url: '/api/v1/runs/r_missing' })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'RUN_NOT_FOUND' } })
  })

  it('POST /api/v1/runs/:id/cancel cancels a live run with 204 (R22)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/runs/r_1/cancel' })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    expect(state.runs.find((item) => item.id === 'r_1')?.status).toBe('cancelled')
  })

  it('POST cancel on a finished run answers 409 RUN_FINISHED_CONFLICT (R22)', async () => {
    const state = seedState()
    state.runs[1] = run('r_2', { status: 'completed', startedAt: '2026-12-01T07:00:00Z', finishedAt: '2026-12-01T07:30:00Z' })
    state.failWith = { code: 'RUN_FINISHED_CONFLICT', message: 'run already finished' }
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/runs/r_2/cancel' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: 'RUN_FINISHED_CONFLICT' } })
  })

  it('POST /api/v1/runs/:id/resume starts a new run from the failed source (S-11 R13/E9)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/runs/r_2/resume', payload: {} })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toMatchObject({ id: 'r_resumed', resumedFrom: 'r_2', trigger: 'manual' })
    expect(state.runs.some((item) => item.id === 'r_resumed')).toBe(true)
  })

  it('POST resume conflicts: non-failed source → 409 (S-11 E10), unknown fromStepId → 409 (R14)', async () => {
    const app = appWith(seedState())
    const live = await app.inject({ method: 'POST', url: '/api/v1/runs/r_1/resume', payload: {} })
    expect(live.statusCode).toBe(409)
    expect(live.json()).toMatchObject({ error: { code: 'RESUME_CONFLICT' } })
    const ghost = await app.inject({ method: 'POST', url: '/api/v1/runs/r_2/resume', payload: { fromStepId: 'ghost' } })
    expect(ghost.statusCode).toBe(409)
    expect(ghost.json()).toMatchObject({ error: { code: 'RESUME_CONFLICT' } })
  })

  it('POST resume rejects an invalid body with 400 and an unknown run with 404', async () => {
    const app = appWith(seedState())
    const bad = await app.inject({ method: 'POST', url: '/api/v1/runs/r_2/resume', payload: { fromStepId: 1 } })
    expect(bad.statusCode).toBe(400)
    expect(bad.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'fromStepId' } } })
    const missing = await app.inject({ method: 'POST', url: '/api/v1/runs/r_missing/resume', payload: {} })
    expect(missing.statusCode).toBe(404)
    expect(missing.json()).toMatchObject({ error: { code: 'RUN_NOT_FOUND' } })
  })
})
