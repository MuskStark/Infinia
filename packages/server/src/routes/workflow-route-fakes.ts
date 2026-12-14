import Fastify from 'fastify'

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
import type { PageQuery } from './helpers.js'
import { registerWorkflowRoutes } from './workflows.js'
import type { WorkflowCompileResult, WorkflowDiagnostic, WorkflowRoutesDeps } from './workflows.js'
import { GRAPH, TEMPLATE_LIST, run, validGraph, workflow } from './workflow-test-support.js'

/**
 * The fake workflow service + app harness of `workflows.test.ts` (moved out of
 * the test file for the 500-line rule): an in-memory `WorkflowRoutesDeps` over
 * seeded resources, with the two seams the contract tests poke — a queued
 * coded error (`failWith`) and a one-shot compile failure (`compileErrors`).
 */

export interface FakeState {
  workflows: Workflow[]
  runs: Run[]
  templates: WorkflowTemplateList
  /** Queued coded error for the next call that throws. */
  failWith: { code: string; message: string } | null
  /** When set, create/update/import/startRun answer with this compile failure. */
  compileErrors: WorkflowDiagnostic[] | null
  lastStartBody: StartRunBody | undefined
  lastImportBody: ImportWorkflowBody | undefined
  lastCreateBody: CreateWorkflowBody | undefined
  lastUpdateBody: UpdateWorkflowBody | undefined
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
      state.lastCreateBody = body
      const created: Workflow = {
        id: `w_${state.workflows.length + 1}`,
        name: body.name,
        ...(body.description === undefined ? {} : { description: body.description }),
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
      state.lastUpdateBody = body
      const found = state.workflows.find((w) => w.id === workflowId)
      if (found === undefined) {
        throw Object.assign(new Error(`workflow '${workflowId}' does not exist`), { code: 'WORKFLOW_NOT_FOUND' })
      }
      // PUT whole replace: an absent description clears the saved one (card W6).
      const updated: Workflow = {
        id: found.id,
        name: body.name,
        ...(body.description === undefined ? {} : { description: body.description }),
        graph: body.graph,
        createdAt: found.createdAt,
        updatedAt: '2026-12-03T09:00:00Z',
      }
      const outcome = compileResult(state, updated)
      if (outcome.ok) state.workflows[state.workflows.indexOf(found)] = outcome.resource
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
    // The validate-route contract lives in workflows-validate.test.ts.
    validateWorkflow: async () => ({ valid: true, errors: [] }),
  }
}

/** The test app: the workflow routes over the fake service seam. */
export function appWith(state: FakeState): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerWorkflowRoutes(app, fakeDeps(state))
  return app
}

export function seedState(): FakeState {
  return {
    workflows: [workflow()],
    runs: [run('r_1'), run('r_2', { status: 'failed', startedAt: '2026-12-01T07:00:00Z' })],
    templates: TEMPLATE_LIST,
    failWith: null,
    compileErrors: null,
    lastStartBody: undefined,
    lastImportBody: undefined,
    lastCreateBody: undefined,
    lastUpdateBody: undefined,
  }
}
