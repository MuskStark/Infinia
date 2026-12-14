import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type { WorkflowGraph, WorkflowValidation } from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerWorkflowRoutes } from './workflows.js'
import type { WorkflowRoutesDeps } from './workflows.js'
import { GRAPH, validGraph } from './workflow-test-support.js'

/**
 * The `POST /api/v1/workflows/validate` route contract (specs/http
 * 路由表补记, ui-workflow R19; card W2 moved these out of workflows.test.ts
 * for the 500-line rule): the save-path validation answered as 200 data —
 * never 422 — with the same diagnostics and codes the save routes use.
 */

/** A deps object where only `validateWorkflow` is live; everything else fails loudly. */
function depsWith(validate: (graph: WorkflowGraph) => Promise<WorkflowValidation>): WorkflowRoutesDeps {
  const unused = (): never => {
    throw new Error('not used by the validate suite')
  }
  return {
    listWorkflows: unused,
    createWorkflow: unused,
    getWorkflow: unused,
    updateWorkflow: unused,
    deleteWorkflow: unused,
    listWorkflowTemplates: unused,
    importWorkflow: unused,
    validateWorkflow: async (graph) => validate(graph),
    startRun: unused,
    listRuns: unused,
    getRun: unused,
    cancelRun: unused,
    resumeRun: unused,
  }
}

function appWith(validate: (graph: WorkflowGraph) => Promise<WorkflowValidation>): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerWorkflowRoutes(app, depsWith(validate))
  return app
}

describe('validate route (ui-workflow R19, specs/http 路由表补记)', () => {
  it('answers 200 {valid, errors} with the save-path diagnostics as data, never 422', async () => {
    const app = appWith(async (graph) =>
      graph.nodes.length === 0
        ? { valid: false, errors: [{ code: 'NO_START', message: 'graph has no start node' }] }
        : { valid: true, errors: [] },
    )
    const clean = await app.inject({ method: 'POST', url: '/api/v1/workflows/validate', payload: { graph: validGraph() } })
    expect(clean.statusCode).toBe(200)
    expect(clean.json()).toEqual({ valid: true, errors: [] })
    const broken = await app.inject({ method: 'POST', url: '/api/v1/workflows/validate', payload: { graph: { nodes: [], edges: [] } } })
    expect(broken.statusCode).toBe(200)
    expect(broken.json()).toEqual({ valid: false, errors: [{ code: 'NO_START', message: 'graph has no start node' }] })
    // The diagnostics carry the offending node as `nodeId` (ui-workflow R19).
    const appWithNodes = appWith(async () => ({
      valid: false,
      errors: [{ code: 'UNKNOWN_TOOL', message: 'tool "ghost" is not registered', nodeId: 'draft' }],
    }))
    const failing = await appWithNodes.inject({ method: 'POST', url: '/api/v1/workflows/validate', payload: { graph: GRAPH } })
    expect(failing.statusCode).toBe(200)
    expect(failing.json()).toEqual({
      valid: false,
      errors: [{ code: 'UNKNOWN_TOOL', message: 'tool "ghost" is not registered', nodeId: 'draft' }],
    })
  })

  it('answers 400 INVALID_BODY for a body without a graph', async () => {
    const app = appWith(async () => ({ valid: true, errors: [] }))
    const res = await app.inject({ method: 'POST', url: '/api/v1/workflows/validate', payload: {} })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })
})
