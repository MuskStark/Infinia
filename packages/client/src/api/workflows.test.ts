import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse, textResponse, validGraph } from './test-support.js'

// Workflow/template/run routes with the S-15 examples: E21 budget exhaustion
// and the route-table conflicts (RUN_FINISHED_CONFLICT).

const WORKFLOW = {
  id: 'w_1',
  name: '周报生成',
  graph: validGraph(),
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
}

const TEMPLATE = {
  id: 'tpl_1',
  name: '模板',
  description: '说明',
  graph: validGraph(),
}

const RUN = {
  id: 'r_1',
  workflowId: 'w_1',
  status: 'running',
  input: { topic: '周报' },
  steps: [{ stepId: 'draft', status: 'completed', output: { ok: true } }],
  startedAt: '2026-12-01T08:00:00Z',
}

const DOCUMENT = {
  kind: 'infinia-workflow',
  specVersion: 1,
  name: '周报生成',
  exportedAt: '2026-12-03T08:00:00Z',
  graph: validGraph(),
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('workflows api', () => {
  it('lists, creates, reads, updates and deletes workflows', async () => {
    const { api, requests } = withApi((request) => {
      if (request.method === 'POST') return jsonResponse(201, WORKFLOW)
      if (request.method === 'DELETE') return new Response(null, { status: 204 })
      if (request.method === 'PUT')
        return jsonResponse(200, { ...WORKFLOW, name: '周报生成 v2' })
      return request.url.pathname === '/api/v1/workflows'
        ? jsonResponse(200, { items: [WORKFLOW], nextCursor: null })
        : jsonResponse(200, WORKFLOW)
    })
    const list = await api.workflows.listWorkflows({ limit: 20 })
    expect(list.items[0]!.id).toBe('w_1')
    const created = await api.workflows.createWorkflow({ name: '周报生成' })
    expect(created.id).toBe('w_1')
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual({ name: '周报生成' })
    const fetched = await api.workflows.getWorkflow('w_1')
    expect(fetched.createdAt).toBe('2026-12-01T08:00:00Z')
    const updated = await api.workflows.updateWorkflow('w_1', {
      name: '周报生成 v2',
      graph: WORKFLOW.graph,
    })
    expect(updated.name).toBe('周报生成 v2')
    await expect(api.workflows.deleteWorkflow('w_1')).resolves.toBeUndefined()
    expect(requests[4]!.method).toBe('DELETE')
  })

  it('reports WORKFLOW_NOT_FOUND on a missing id', async () => {
    const { api } = withApi(() => envelopeError(404, 'WORKFLOW_NOT_FOUND', 'no such workflow'))
    await expect(api.workflows.getWorkflow('w_missing')).rejects.toMatchObject({
      status: 404,
      code: 'WORKFLOW_NOT_FOUND',
    })
  })

  it('lists templates and imports an exported document (R21 envelope)', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname === '/api/v1/workflows/templates'
        ? jsonResponse(200, { items: [TEMPLATE], nextCursor: null })
        : jsonResponse(201, WORKFLOW),
    )
    const templates = await api.workflows.listWorkflowTemplates()
    expect(templates.items[0]!.description).toBe('说明')
    await expect(api.workflows.importWorkflow(DOCUMENT)).resolves.toMatchObject({ id: 'w_1' })
    expect(requests[1]!.url.pathname).toBe('/api/v1/workflows/import')
    // The document envelope travels as-is (R21: 导入 body 即该文档).
    expect(JSON.parse(requests[1]!.bodyText!)).toEqual(DOCUMENT)
  })

  it('reports UNPROCESSABLE_WORKFLOW_INVALID for a foreign document version (S-10 R18)', async () => {
    const { api } = withApi(() =>
      envelopeError(422, 'UNPROCESSABLE_WORKFLOW_INVALID', 'workflow document kind or specVersion is not supported'),
    )
    await expect(
      api.workflows.importWorkflow({ ...DOCUMENT, specVersion: 2 }),
    ).rejects.toMatchObject({ status: 422, code: 'UNPROCESSABLE_WORKFLOW_INVALID' })
  })

  it('accepts a run with 202 and passes the input through (R22)', async () => {
    const { api, requests } = withApi((request) => {
      if (request.method === 'POST') return jsonResponse(202, RUN)
      return request.url.pathname === '/api/v1/workflows/w_1/runs'
        ? jsonResponse(200, { items: [RUN], nextCursor: null })
        : jsonResponse(200, RUN)
    })
    const run = await api.workflows.startRun('w_1', { input: { topic: '周报' }, sandbox: 'read-only' })
    expect(run.status).toBe('running')
    expect(requests[0]!.url.pathname).toBe('/api/v1/workflows/w_1/runs')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ input: { topic: '周报' }, sandbox: 'read-only' })
    const runs = await api.workflows.listRuns('w_1', { cursor: 'c9' })
    expect(runs.items[0]!.steps[0]!.stepId).toBe('draft')
    expect(requests[1]!.url.searchParams.get('cursor')).toBe('c9')
    const single = await api.workflows.getRun('r_1')
    expect(single.input).toEqual({ topic: '周报' })
  })

  it('reports BUDGET_EXHAUSTED at start (E21) and RUN_FINISHED_CONFLICT on cancel', async () => {
    const { api } = withApi((request) =>
      request.url.pathname === '/api/v1/runs/r_1/cancel'
        ? envelopeError(409, 'RUN_FINISHED_CONFLICT', 'run already finished')
        : envelopeError(429, 'BUDGET_EXHAUSTED', 'budget used up'),
    )
    await expect(api.workflows.startRun('w_1', {})).rejects.toMatchObject({
      status: 429,
      code: 'BUDGET_EXHAUSTED',
    })
    await expect(api.workflows.cancelRun('r_1')).rejects.toMatchObject({
      status: 409,
      code: 'RUN_FINISHED_CONFLICT',
    })
  })

  it('cancels a live run with 204', async () => {
    const { api } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.workflows.cancelRun('r_2')).resolves.toBeUndefined()
  })

  it('resumes a failed run and reports the new run (S-11 R13/E9)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(202, { ...RUN, id: 'r_resumed', resumedFrom: 'r_1', status: 'running' }),
    )
    const resumed = await api.workflows.resumeRun('r_1', { fromStepId: 'save' })
    expect(resumed.id).toBe('r_resumed')
    expect(resumed.resumedFrom).toBe('r_1')
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/runs/r_1/resume')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ fromStepId: 'save' })
  })

  it('reports RESUME_CONFLICT for a non-failed source (S-11 E10)', async () => {
    const { api } = withApi(() => envelopeError(409, 'RESUME_CONFLICT', 'run is not resumable'))
    await expect(api.workflows.resumeRun('r_1')).rejects.toMatchObject({
      status: 409,
      code: 'RESUME_CONFLICT',
    })
  })

  it('validates a graph as data without needing the workflow to exist (ui-workflow R19)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, {
        valid: false,
        errors: [{ code: 'NO_START', message: 'graph has no start node' }],
      }),
    )
    const result = await api.workflows.validate(validGraph())
    expect(result).toEqual({
      valid: false,
      errors: [{ code: 'NO_START', message: 'graph has no start node' }],
    })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/workflows/validate')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ graph: validGraph() })
  })

  it('answers valid for a clean graph', async () => {
    const { api } = withApi(() => jsonResponse(200, { valid: true, errors: [] }))
    await expect(api.workflows.validate(validGraph())).resolves.toEqual({ valid: true, errors: [] })
  })

  it('streams the assist events of one turn (ui-workflow R30)', async () => {
    const canvas = { name: '周报生成', graph: validGraph() }
    const RECEIPT = '"receipt":{"addedNodes":1,"removedNodes":0,"updatedNodes":0,"addedEdges":1,"removedEdges":0}'
    const sse =
      'event: assist.delta\ndata: {"type":"assist.delta","text":"好的"}\n\n' +
      'event: assist.tool\ndata: {"type":"assist.tool","id":"c1","name":"inspect_current_flow","state":"calling"}\n\n' +
      ': heartbeat\n\n' +
      'event: assist.applied\ndata: {"type":"assist.applied","summary":"新增节点","changedNodeIds":["start"],' +
      RECEIPT + ',"graph":' + JSON.stringify(validGraph()) + '}\n\n' +
      'event: assist.done\ndata: {"type":"assist.done"}\n\n'
    const { api, requests } = withApi(() => textResponse(200, sse, 'text/event-stream; charset=utf-8'))
    const events = []
    for await (const event of api.workflows.assist({ message: '加一个抓取节点', history: [], canvas })) {
      events.push(event)
    }
    expect(events.map((event) => event.type)).toEqual([
      'assist.delta',
      'assist.tool',
      'assist.applied',
      'assist.done',
    ])
    expect(events[2]).toMatchObject({ type: 'assist.applied', summary: '新增节点', changedNodeIds: ['start'] })
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/workflows/assist')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ message: '加一个抓取节点', history: [], canvas })
  })

  it('ends the assist iteration at the typed error event (mid-stream failure)', async () => {
    const sse =
      'event: assist.delta\ndata: {"type":"assist.delta","text":"一半"}\n\n' +
      'event: error\ndata: {"type":"error","error":{"code":"LLM_REQUEST_FAILED","message":"upstream down"}}\n\n' +
      'event: assist.done\ndata: {"type":"assist.done"}\n\n'
    const { api } = withApi(() => textResponse(200, sse, 'text/event-stream'))
    const events = []
    for await (const event of api.workflows.assist({ message: 'm', history: [], canvas: { name: 'x', graph: validGraph() } })) {
      events.push(event)
    }
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({ type: 'error', error: { code: 'LLM_REQUEST_FAILED', message: 'upstream down' } })
  })

  it('maps HTTP failures of the assist route onto ApiError before the stream', async () => {
    const { api } = withApi(() => envelopeError(401, 'UNAUTHORIZED', 'Missing or invalid bearer token.'))
    await expect(
      api.workflows.assist({ message: 'm', history: [], canvas: { name: 'x', graph: validGraph() } }).next(),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' })
  })
})
