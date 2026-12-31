import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, RunSchema, WorkflowSchema } from '@infinia/v2-protocol'
import type { Event, WorkflowGraph } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MemoryLineStore } from '../session/memory-store.js'
import type { Capability } from '../permission/index.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolContext, ToolResult } from '../tools/types.js'
import { WorkflowService } from './runner-service.js'
import type { WorkflowServiceDeps } from './runner-service.js'
import { WorkflowError, WorkflowRunStore } from './run-store.js'

// S-10/S-11 service seam (card R2.8b): WorkflowService aligned with the
// server's WorkflowRoutesDeps signatures — CRUD over StorePort, compile with
// the registry catalog (UNKNOWN_TOOL), run start with input validation and
// budget, cancel, and the approval seam for the next card. Resume semantics
// live in runner-service-resume.test.ts.

interface ServiceRig {
  service: WorkflowService
  store: MemoryLineStore
  clock: FakeClock
  writes: Array<Record<string, unknown>>
  gate: { open: () => void; promise: Promise<void> }
  frames: Event[]
  approvals: Event[]
}

function fakeTool<I>(
  name: string,
  capability: Capability,
  schema: z.ZodType<I>,
  execute: (input: I, ctx: ToolContext) => Promise<ToolResult>,
): Tool<I> {
  return { name, description: `test tool ${name}`, inputSchema: schema, capability, execute }
}

function newServiceRig(overrides: Partial<WorkflowServiceDeps> = {}): ServiceRig {
  const store = new MemoryLineStore()
  const clock = new FakeClock(Date.now())
  const writes: Array<Record<string, unknown>> = []
  let openGate = (): void => {}
  const gatePromise = new Promise<void>((resolve) => {
    openGate = resolve
  })
  const registry = new ToolRegistry()

  registry.register(
    fakeTool('probe-read', { effect: 'read', scope: 'workspace' }, z.object({ path: z.string() }), async () => {
      return { ok: true, output: { content: 'X CONTENT' } }
    }),
  )
  registry.register(
    fakeTool(
      'probe-write',
      { effect: 'write', scope: 'workspace' },
      z.object({ path: z.string(), content: z.string() }),
      async (input) => {
        writes.push({ ...input })
        return { ok: true, output: { written: input.path } }
      },
    ),
  )
  registry.register(
    fakeTool(
      'probe-exec-ok',
      { effect: 'execute', scope: 'workspace' },
      z.object({ command: z.string() }),
      async (input) => ({ ok: true, output: { ran: input.command } }),
    ),
  )
  registry.register(
    fakeTool('probe-gated', { effect: 'execute', scope: 'workspace' }, z.object({ command: z.string() }), (_input, ctx) => {
      return new Promise<ToolResult>((resolve) => {
        const onAbort = (): void => resolve({ ok: true, output: null })
        if (ctx.signal.aborted) {
          onAbort()
          return
        }
        ctx.signal.addEventListener('abort', onAbort, { once: true })
        void gatePromise.then(() => {
          ctx.signal.removeEventListener('abort', onAbort)
          resolve({ ok: true, output: null })
        })
      })
    }),
  )

  const frames: Event[] = []
  const approvals: Event[] = []
  let seq = 0
  let runSeq = 0
  const deps: WorkflowServiceDeps = {
    store,
    clock,
    registry,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    defaultSandbox: 'workspace-write',
    generateWorkflowId: () => `w_${String(++seq).padStart(3, '0')}`,
    generateRunId: () => `r_${String(++runSeq + 500).padStart(3, '0')}`,
    onFrame: (_runId, frame) => frames.push(frame),
    onApprovalRequired: (_runId, frame) => approvals.push(frame),
  }
  return {
    service: new WorkflowService({ ...deps, ...overrides }),
    store,
    clock,
    writes,
    gate: { open: openGate, promise: gatePromise },
    frames,
    approvals,
  }
}

async function untilTerminal(
  service: WorkflowService,
  runId: string,
  timeoutMs = 3000,
): Promise<Awaited<ReturnType<WorkflowService['getRun']>>> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const run = await service.getRun(runId)
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') return run
    if (Date.now() > deadline) throw new Error(`run ${runId} did not settle, still ${run.status}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const TWO_STEP: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: 'p', required: true }] },
    { id: 'read', type: 'tool', tool: 'probe-read', params: { path: '{{input.path}}' } },
    {
      id: 'save',
      type: 'tool',
      tool: 'probe-write',
      params: { path: 'copy.md', content: '{{nodes.read.output.content}}' },
    },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'save' },
  ],
}

const GATED_GRAPH: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'g', type: 'tool', tool: 'probe-gated', params: { command: 'wait' } },
  ],
  edges: [{ from: 'start', to: 'g' }],
}

describe('WorkflowService — workflow CRUD over StorePort', () => {
  it('creates workflows with an empty canvas when no graph is given', async () => {
    const { service } = newServiceRig()
    const result = await service.createWorkflow({ name: 'Blank' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(WorkflowSchema.safeParse(result.resource).success).toBe(true)
    expect(result.resource).toMatchObject({ id: 'w_001', name: 'Blank', graph: { nodes: [], edges: [] } })
    expect(await service.getWorkflow(result.resource.id)).toMatchObject({ name: 'Blank' })
  })

  it('persists the description; empty string stores as absent; PUT replaces it (ui-workflow R18, card W6)', async () => {
    const { service } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', description: '每周生成周报', graph: TWO_STEP })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.resource.description).toBe('每周生成周报')
    // Round-trips through the store and the list rendering.
    await expect(service.getWorkflow(created.resource.id)).resolves.toMatchObject({ description: '每周生成周报' })
    const listed = await service.listWorkflows({ limit: 50 })
    expect(listed.items[0]?.description).toBe('每周生成周报')

    // Empty string stores as absent (R1 「—」placeholder).
    const blank = await service.createWorkflow({ name: 'No blurb', description: '' })
    expect(blank.ok).toBe(true)
    if (!blank.ok) return
    expect(blank.resource).not.toHaveProperty('description')
    await expect(service.getWorkflow(blank.resource.id)).resolves.not.toHaveProperty('description')

    // PUT is a whole replace: absent clears the saved blurb, a new text writes it.
    const cleared = await service.updateWorkflow(created.resource.id, { name: 'W', graph: TWO_STEP })
    expect(cleared.ok).toBe(true)
    if (!cleared.ok) return
    expect(cleared.resource).not.toHaveProperty('description')
    const rewritten = await service.updateWorkflow(created.resource.id, {
      name: 'W',
      graph: TWO_STEP,
      description: '新的说明',
    })
    expect(rewritten.ok).toBe(true)
    if (!rewritten.ok) return
    expect(rewritten.resource.description).toBe('新的说明')
  })

  it('compiles the graph on create and answers diagnostics on failure (UNKNOWN_TOOL)', async () => {
    const { service } = newServiceRig()
    const bad = await service.createWorkflow({
      name: 'Broken',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 't', type: 'tool', tool: 'no-such-tool', params: {} },
        ],
        edges: [{ from: 'start', to: 't' }],
      },
    })
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.errors[0]?.code).toBe('UNKNOWN_TOOL')
    // E14: the workflow is not created.
    await expect(service.listWorkflows({ limit: 50 })).resolves.toMatchObject({ items: [], nextCursor: null })
  })

  it('updates recompile; unknown ids raise WORKFLOW_NOT_FOUND; delete removes', async () => {
    const { service } = newServiceRig()
    const created = await service.createWorkflow({ name: 'One', graph: TWO_STEP })
    expect(created.ok).toBe(true)
    const id = created.ok ? created.resource.id : ''

    const updated = await service.updateWorkflow(id, { name: 'Renamed', graph: TWO_STEP })
    expect(updated.ok).toBe(true)
    if (updated.ok) expect(updated.resource).toMatchObject({ id, name: 'Renamed' })

    const broken = await service.updateWorkflow(id, {
      name: 'X',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'a', type: 'tool', tool: 'probe-read', params: {} },
          { id: 'b', type: 'tool', tool: 'probe-read', params: {} },
        ],
        edges: [
          { from: 'start', to: 'a' },
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      },
    })
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.errors[0]?.code).toBe('CYCLE')

    await expect(service.updateWorkflow('w_missing', { name: 'X', graph: TWO_STEP })).rejects.toMatchObject({
      code: 'WORKFLOW_NOT_FOUND',
    })
    await expect(service.getWorkflow('w_missing')).rejects.toMatchObject({ code: 'WORKFLOW_NOT_FOUND' })

    await service.deleteWorkflow(id)
    await expect(service.getWorkflow(id)).rejects.toMatchObject({ code: 'WORKFLOW_NOT_FOUND' })
    await expect(service.deleteWorkflow(id)).rejects.toMatchObject({ code: 'WORKFLOW_NOT_FOUND' })
  })

  it('lists workflows newest first with cursor pagination', async () => {
    const { service } = newServiceRig()
    for (const name of ['A', 'B', 'C']) await service.createWorkflow({ name })
    const page1 = await service.listWorkflows({ limit: 2 })
    expect(page1.items.map((w) => w.name)).toEqual(['C', 'B'])
    expect(page1.nextCursor).toBe(page1.items[1]?.id)
    const page2 = await service.listWorkflows({ limit: 2, cursor: page1.nextCursor ?? '' })
    expect(page2.items.map((w) => w.name)).toEqual(['A'])
    expect(page2.nextCursor).toBeNull()
  })

  it('serves at least three new-written templates including a condition demo', async () => {
    const { service } = newServiceRig()
    const templates = await service.listWorkflowTemplates({ limit: 50 })
    expect(templates.items.length).toBeGreaterThanOrEqual(3)
    const ids = new Set(templates.items.map((t) => t.id))
    expect(ids.size).toBe(templates.items.length)
    expect(templates.items.some((t) => t.graph.nodes.some((n) => n.type === 'condition'))).toBe(true)
    expect(templates.items.every((t) => t.graph.nodes.some((n) => n.type === 'start'))).toBe(true)
  })

  it('import accepts the {name, graph} subset like create does', async () => {
    const { service } = newServiceRig()
    const result = await service.importWorkflow({ name: 'Imported', graph: TWO_STEP })
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.resource).toMatchObject({ name: 'Imported' })
  })
})

describe('WorkflowService — startRun', () => {
  it('validates run input against the start fields (E18) and creates no record', async () => {
    const { service, store } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: TWO_STEP })
    const id = created.ok ? created.resource.id : ''
    await expect(service.startRun(id, { input: {} })).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'INPUT_REQUIRED', node: 'start', param: 'path' }],
    })
    await expect(service.startRun(id, { input: { path: 7 } })).resolves.toMatchObject({
      ok: false,
      errors: [{ code: 'INPUT_TYPE', node: 'start', param: 'path' }],
    })
    expect(await store.list('runs/item/')).toEqual([])
    await expect(service.startRun('w_missing', { input: {} })).rejects.toMatchObject({
      code: 'WORKFLOW_NOT_FOUND',
    })
  })

  it('starts a manual run end-to-end with the default sandbox and completes it', async () => {
    const { service, writes, frames } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: TWO_STEP })
    const id = created.ok ? created.resource.id : ''
    const result = await service.startRun(id, { input: { path: 'a.md' } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const started = result.resource
    expect(RunSchema.safeParse(started).success).toBe(true)
    expect(started).toMatchObject({ workflowId: id, status: 'running', trigger: 'manual', sandbox: 'workspace-write' })

    const finished = await untilTerminal(service, started.id)
    expect(finished.status).toBe('completed')
    expect(writes).toEqual([{ path: 'copy.md', content: 'X CONTENT' }])
    // Frames were published (onFrame) with the run id key.
    expect(frames[0]?.type).toBe('run.updated')
    expect(frames[0]?.sessionId).toBe(started.id)
  })

  it('honors an explicit sandbox on the run record (R19)', async () => {
    const { service, writes } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: TWO_STEP })
    const id = created.ok ? created.resource.id : ''
    const result = await service.startRun(id, { input: { path: 'a.md' }, sandbox: 'full-access' })
    expect(result.ok).toBe(true)
    if (result.ok) {
      const finished = await untilTerminal(service, result.resource.id)
      expect(finished.sandbox).toBe('full-access')
    }
    expect(writes).toEqual([{ path: 'copy.md', content: 'X CONTENT' }])
  })

  it('raises BUDGET_EXHAUSTED before any record is written (R20/E19)', async () => {
    const store = new MemoryLineStore()
    const clock = new FakeClock()
    const service = new WorkflowService({
      store,
      clock,
      registry: new ToolRegistry(),
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
      workspaceRoot: '/ws',
      checkBudget: () => false,
    })
    const created = await service.createWorkflow({ name: 'W' })
    const id = created.ok ? created.resource.id : ''
    await expect(service.startRun(id, {})).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    expect(await store.list('runs/item/')).toEqual([])
  })

  it('supports the schedule/tool delivery seam (ScheduleRoutesDeps alignment)', async () => {
    const { service } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: TWO_STEP })
    const id = created.ok ? created.resource.id : ''
    const run = await service.startRunForTrigger({ workflowId: id, input: { path: 'a.md' }, trigger: 'schedule' })
    expect(run.trigger).toBe('schedule')
    const finished = await untilTerminal(service, run.id)
    expect(finished.status).toBe('completed')
    await expect(service.startRunForTrigger({ workflowId: 'w_missing', trigger: 'schedule' })).rejects.toMatchObject({
      code: 'WORKFLOW_NOT_FOUND',
    })
  })
})

describe('WorkflowService — cancel and run listing', () => {
  it('cancels a live run and reports conflicts for missing/finished runs (E8 tail)', async () => {
    const { service, gate } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: GATED_GRAPH })
    const id = created.ok ? created.resource.id : ''
    // full-access so the gated execute tool runs instead of pausing on ask.
    const result = await service.startRun(id, { input: {}, sandbox: 'full-access' })
    if (!result.ok) throw new Error('startRun failed')
    const runId = result.resource.id

    await expect(service.cancelRun('r_missing')).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
    await service.cancelRun(runId)
    const cancelled = await untilTerminal(service, runId)
    expect(cancelled.status).toBe('cancelled')
    await expect(service.cancelRun(runId)).rejects.toMatchObject({ code: 'RUN_FINISHED_CONFLICT' })
    gate.open()
  })

  it('lists runs of a workflow newest first', async () => {
    const { service } = newServiceRig()
    const created = await service.createWorkflow({ name: 'W', graph: TWO_STEP })
    const id = created.ok ? created.resource.id : ''
    const r1 = await service.startRun(id, { input: { path: 'a.md' } })
    const r2 = await service.startRun(id, { input: { path: 'b.md' } })
    const run1 = r1.ok ? r1.resource : null
    const run2 = r2.ok ? r2.resource : null
    if (run1 === null || run2 === null) throw new Error('startRun failed')
    await untilTerminal(service, run1.id)
    await untilTerminal(service, run2.id)
    const list = await service.listRuns(id, { limit: 10 })
    expect(list.items.map((r) => r.id)).toEqual([run2.id, run1.id])
  })
})

describe('WorkflowService — live-run capacity gate (S-10 R31〔2026-12-29 补 · 安全审查〕)', () => {
  it('rejects a start past the live cap with BUDGET_EXHAUSTED; a freed slot admits again', async () => {
    const { service, gate } = newServiceRig({ maxLiveRuns: 1 })
    const created = await service.createWorkflow({ name: 'W', graph: GATED_GRAPH })
    const id = created.ok ? created.resource.id : ''
    // full-access so the gated execute tool runs instead of pausing on ask;
    // it holds the only live slot, so the next start is refused before any
    // record write.
    const first = await service.startRun(id, { input: {}, sandbox: 'full-access' })
    if (!first.ok) throw new Error('startRun failed')
    await expect(service.startRun(id, { input: {}, sandbox: 'full-access' })).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED', message: expect.stringContaining('capacity') })
    await expect(service.getRun('r_502')).rejects.toMatchObject({ code: 'RUN_NOT_FOUND' })
    gate.open()
    await untilTerminal(service, first.resource.id)
    const second = await service.startRun(id, { input: {}, sandbox: 'full-access' })
    if (!second.ok) throw new Error('startRun failed')
    gate.open()
    await untilTerminal(service, second.resource.id)
  })
})

describe('WorkflowService — approval seam and recovery', () => {
  it('an ask step suspends the run; resumeRunAfterApproval completes it (E12)', async () => {
    const { service, approvals } = newServiceRig()
    const created = await service.createWorkflow({
      name: 'W',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'cmd', type: 'tool', tool: 'probe-exec-ok', params: { command: 'deploy.sh' } },
        ],
        edges: [{ from: 'start', to: 'cmd' }],
      },
    })
    const id = created.ok ? created.resource.id : ''
    const result = await service.startRun(id, { input: {}, sandbox: 'read-only' })
    if (!result.ok) throw new Error('startRun failed')
    const runId = result.resource.id

    const deadline = Date.now() + 2000
    let run = await service.getRun(runId)
    while (run.status !== 'awaiting-approval' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      run = await service.getRun(runId)
    }
    expect(run.status).toBe('awaiting-approval')
    expect(approvals).toHaveLength(1)
    expect(approvals[0]?.type).toBe('approval.requested')

    await service.resumeRunAfterApproval(runId, 'cmd', 'allow-once')
    const finished = await untilTerminal(service, runId)
    expect(finished.status).toBe('completed')
  })

  it('recovers interrupted runs as failed (E17 via the service)', async () => {
    const store = new MemoryLineStore()
    const clock = new FakeClock()
    const service = new WorkflowService({
      store,
      clock,
      registry: new ToolRegistry(),
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
      workspaceRoot: '/ws',
    })
    // Seed an interrupted run the way a crash would leave it.
    const runStore = new WorkflowRunStore({ store, clock })
    const compiled = await service.createWorkflow({ name: 'W' })
    const record = {
      id: 'r_int',
      workflowId: compiled.ok ? compiled.resource.id : 'w_x',
      input: {},
      sandbox: 'workspace-write' as const,
      trigger: 'manual' as const,
      plan: { steps: [] },
      startedAt: '2026-12-03T08:00:00.000Z',
      outputs: {},
    }
    await runStore.create(record)
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'running' },
    })
    expect(await service.recover()).toEqual(['r_int'])
    const run = await service.getRun('r_int')
    expect(run.status).toBe('failed')
    expect(run.error?.code).toBe('INTERRUPTED')
  })
})

describe('WorkflowError — coded domain errors', () => {
  it('carries the machine-readable code for the server envelope', () => {
    const error = new WorkflowError('RESUME_CONFLICT', 'only failed or cancelled runs resume')
    expect(error.code).toBe('RESUME_CONFLICT')
    expect(error.name).toBe('WorkflowError')
  })
})
