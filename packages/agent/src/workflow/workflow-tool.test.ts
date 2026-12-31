import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort } from '@infinia/v2-protocol'
import type { Event, Logger, SandboxLevel } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { MemoryLineStore } from '../session/memory-store.js'
import type { Capability } from '../permission/index.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolContext, ToolResult } from '../tools/types.js'
import { WorkflowService } from './runner-service.js'
import { createWorkflowTool, WORKFLOW_TOOL_TIMEOUT_MS, WorkflowToolInputSchema } from './workflow-tool.js'
import type { WorkflowToolInput } from './workflow-tool.js'

/**
 * The `workflow` tool (card R2.8c, spec S-10 §`workflow` 工具 + the card's
 * wait/timeout extension, E16/E18 shape): starts a run with trigger `"tool"`,
 * synchronously waits to a terminal state or `awaiting-approval`, and reports
 * `pendingApprovalId` in the output so the model relays it. Run frames stay
 * keyed by the run id — nothing lands under the calling session's log key.
 */

function fakeTool<I>(
  name: string,
  capability: Capability,
  schema: z.ZodType<I>,
  execute: (input: I, ctx: ToolContext) => Promise<ToolResult>,
): Tool<I> {
  return { name, description: `test tool ${name}`, inputSchema: schema, capability, execute }
}

/** A wall-clock Clock over the real timers (the wait loop needs real time). */
const realClock = {
  now: (): number => Date.now(),
  setTimeout(handler: () => void, ms: number): { cancel: () => void } {
    const timer = setTimeout(handler, ms)
    return { cancel: () => clearTimeout(timer) }
  },
  clearTimeout(timer: { cancel: () => void }): void {
    timer.cancel()
  },
}

const noopLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => noopLogger,
}

interface ToolRig {
  service: WorkflowService
  store: MemoryLineStore
  tool: Tool<WorkflowToolInput>
  gate: { open: () => void; promise: Promise<void> }
  approvals: Event[]
}

function newToolRig(): ToolRig {
  const store = new MemoryLineStore()
  const clock = new FakeClock(Date.now())
  let openGate = (): void => {}
  const gatePromise = new Promise<void>((resolve) => {
    openGate = resolve
  })
  const registry = new ToolRegistry()
  registry.register(
    fakeTool('probe-read', { effect: 'read', scope: 'workspace' }, z.object({ path: z.string() }), async () => ({
      ok: true,
      output: { content: 'X CONTENT' },
    })),
  )
  registry.register(
    fakeTool(
      'probe-write',
      { effect: 'write', scope: 'workspace' },
      z.object({ path: z.string(), content: z.string() }),
      async () => ({ ok: true, output: { written: true } }),
    ),
  )
  // execute + workspace asks under every sandbox below full-access (§3.4).
  registry.register(
    fakeTool(
      'probe-exec-ok',
      { effect: 'execute', scope: 'workspace' },
      z.object({ command: z.string() }),
      async (input) => ({ ok: true, output: { ran: input.command } }),
    ),
  )
  registry.register(
    fakeTool('probe-gated', { effect: 'read', scope: 'workspace' }, z.object({ command: z.string() }), (_input, ctx) => {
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
  const approvals: Event[] = []
  const service = new WorkflowService({
    store,
    clock,
    registry,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    defaultSandbox: 'workspace-write',
    onApprovalRequired: (_runId, frame) => approvals.push(frame),
  })
  const tool = createWorkflowTool({ workflows: service, clock: realClock, pollMs: 5 })
  return { service, store, tool, gate: { open: openGate, promise: gatePromise }, approvals }
}

async function createTwoStep(service: WorkflowService, name = 'Two step'): Promise<string> {
  const created = await service.createWorkflow({
    name,
    graph: {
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
    },
  })
  if (!created.ok) throw new Error(`fixture workflow failed: ${created.errors[0]?.code}`)
  return created.resource.id
}

function gatedWorkflow(service: WorkflowService, name: string): Promise<string> {
  return service.createWorkflow({
    name,
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'g', type: 'tool', tool: 'probe-gated', params: { command: 'wait' } },
      ],
      edges: [{ from: 'start', to: 'g' }],
    },
  }).then((created) => {
    if (!created.ok) throw new Error(`fixture workflow failed: ${created.errors[0]?.code}`)
    return created.resource.id
  })
}

async function askWorkflow(service: WorkflowService): Promise<string> {
  const created = await service.createWorkflow({
    name: 'Ask',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'cmd', type: 'tool', tool: 'probe-exec-ok', params: { command: 'deploy.sh' } },
      ],
      edges: [{ from: 'start', to: 'cmd' }],
    },
  })
  if (!created.ok) throw new Error(`fixture workflow failed: ${created.errors[0]?.code}`)
  return created.resource.id
}

function callsOf(
  rig: ToolRig,
  input: Partial<WorkflowToolInput>,
  signal: AbortSignal,
  sandboxLevel?: SandboxLevel,
) {
  const base =
    input.workflowId === undefined && input.workflowName === undefined ? { workflowId: 'w_missing' } : {}
  return rig.tool.execute({ ...base, ...input } as WorkflowToolInput, {
    sessionId: 's_caller',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/ws',
    grantedPaths: [],
    signal,
    log: noopLogger,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new MemoryLineStore() },
    // specs/workflow R29〔2026-12-29 补 · 安全审查〕: present only when the
    // caller plays a session runner; absent keeps the pre-R29 fallback.
    ...(sandboxLevel !== undefined ? { sandboxLevel } : {}),
  })
}

const noopSignal = new AbortController().signal

interface ToolOutput {
  runId: string
  status: string
  steps?: Array<{ stepId: string; status: string }>
  durationMs?: number
  pendingApprovalId?: string
  timedOut?: boolean
}

async function untilRunStatus(service: WorkflowService, runId: string, status: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const run = await service.getRun(runId)
    if (run.status === status) return
    if (Date.now() > deadline) throw new Error(`run ${runId} stuck at ${run.status}, wanted ${status}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('workflow tool — happy paths (E16 shape)', () => {
  it('waits for a completed run and returns the summary; the run records trigger "tool"', async () => {
    const rig = newToolRig()
    const workflowId = await createTwoStep(rig.service)
    const result = await callsOf(rig, { workflowId, input: { path: 'a.md' } }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as ToolOutput
    expect(output.runId).toMatch(/^r_/)
    expect(output.status).toBe('completed')
    expect(output.steps).toEqual([
      { stepId: 'read', status: 'completed' },
      { stepId: 'save', status: 'completed' },
    ])
    expect(typeof output.durationMs).toBe('number')
    const run = await rig.service.getRun(output.runId)
    expect(run.trigger).toBe('tool')
    expect(run.status).toBe('completed')
    // The calling session's log key stays empty; run frames key by the run id.
    expect(await rig.store.read('s_caller')).toEqual([])
  })

  it('summarizes as "<status> (<completed>/<total> steps)" and declares read/workspace', () => {
    const rig = newToolRig()
    expect(
      rig.tool.summarize?.({
        status: 'completed',
        steps: [{ stepId: 'a', status: 'completed' }, { stepId: 'b', status: 'skipped' }],
      }),
    ).toBe('completed (1/2 steps)')
    expect(rig.tool.target?.({ workflowId: 'w_9' })).toBe('w_9')
    expect(rig.tool.target?.({ workflowName: 'Flow' })).toBe('Flow')
    expect(rig.tool.capability).toEqual({ effect: 'read', scope: 'workspace' })
    expect(WORKFLOW_TOOL_TIMEOUT_MS).toBe(120_000)
  })

  it('resolves the workflow by name when no id is given', async () => {
    const rig = newToolRig()
    await createTwoStep(rig.service, 'Named flow')
    const result = await callsOf(rig, { workflowName: 'Named flow', input: { path: 'a.md' } }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect((result.output as ToolOutput).status).toBe('completed')
  })

  it('returns promptly with the runId when wait is false', async () => {
    const rig = newToolRig()
    const workflowId = await createTwoStep(rig.service)
    const startedAt = Date.now()
    const result = await callsOf(rig, { workflowId, input: { path: 'a.md' }, wait: false }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as ToolOutput
    expect(output.runId).toMatch(/^r_/)
    expect(output.timedOut).toBeUndefined()
    expect(Date.now() - startedAt).toBeLessThan(2000)
    await untilRunStatus(rig.service, output.runId, 'completed')
  })

  // specs/workflow R29〔2026-12-29 补 · 安全审查〕: a session runner's context
  // level binds the run (its write step then denies like a direct call — see
  // workflow-tool-sandbox.test.ts); without it the defaultSandbox fallback
  // stands, unchanged for the direct-tool call shape.
  it('records the calling session sandbox on the run when the context carries one', async () => {
    const rig = newToolRig()
    const workflowId = await createTwoStep(rig.service)
    const result = await callsOf(rig, { workflowId, input: { path: 'a.md' } }, noopSignal, 'read-only')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const run = await rig.service.getRun((result.output as ToolOutput).runId)
    expect(run.sandbox).toBe('read-only')
  })

  it('keeps the defaultSandbox fallback when the context carries no level', async () => {
    const rig = newToolRig()
    const workflowId = await createTwoStep(rig.service)
    const result = await callsOf(rig, { workflowId, input: { path: 'a.md' } }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const run = await rig.service.getRun((result.output as ToolOutput).runId)
    expect(run.sandbox).toBe('workspace-write')
  })
})

describe('workflow tool — waiting limits and approvals', () => {
  it('reports "still running" with the runId when the wait times out', async () => {
    const rig = newToolRig()
    const workflowId = await gatedWorkflow(rig.service, 'Gated')
    const result = await callsOf(rig, { workflowId, timeoutMs: 150 }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as ToolOutput
    expect(output.timedOut).toBe(true)
    expect(output.status).toBe('running')
    expect(output.steps).toEqual([{ stepId: 'g', status: 'running' }])
    expect((await rig.service.getRun(output.runId)).status).toBe('running')
    await rig.service.cancelRun(output.runId)
    rig.gate.open()
  })

  it('surfaces pendingApprovalId when the run pauses; resolving completes it', async () => {
    const rig = newToolRig()
    const workflowId = await askWorkflow(rig.service)
    const result = await callsOf(rig, { workflowId }, noopSignal)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const output = result.output as ToolOutput
    expect(output.status).toBe('awaiting-approval')
    expect(output.pendingApprovalId).toMatch(/^a_/)
    expect(rig.approvals[0]?.sessionId).toBe(output.runId)
    await rig.service.resolveRunApproval(output.pendingApprovalId ?? '', 'allow-once')
    await untilRunStatus(rig.service, output.runId, 'completed')
  })

  it('cancels the run and answers CANCELLED when the calling turn aborts', async () => {
    const rig = newToolRig()
    const workflowId = await gatedWorkflow(rig.service, 'Gated')
    const controller = new AbortController()
    const pending = callsOf(rig, { workflowId }, controller.signal)
    await new Promise((resolve) => setTimeout(resolve, 40))
    controller.abort()
    const result = await pending
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } })
    rig.gate.open()
    const runs = await rig.service.listRuns(workflowId, { limit: 10 })
    expect(runs.items[0]?.status).toBe('cancelled')
  })
})

describe('workflow tool — coded failures', () => {
  it('answers WORKFLOW_NOT_FOUND for an unknown id and name', async () => {
    const rig = newToolRig()
    await createTwoStep(rig.service)
    expect(await callsOf(rig, { workflowId: 'w_ghost' }, noopSignal)).toMatchObject({
      ok: false,
      error: { code: 'WORKFLOW_NOT_FOUND' },
    })
    expect(await callsOf(rig, { workflowName: 'Ghost' }, noopSignal)).toMatchObject({
      ok: false,
      error: { code: 'WORKFLOW_NOT_FOUND' },
    })
  })

  it('answers VALIDATION when the run input misses a required field (E18)', async () => {
    const rig = newToolRig()
    const workflowId = await createTwoStep(rig.service)
    expect(await callsOf(rig, { workflowId, input: {} }, noopSignal)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    })
  })

  it('answers UNPROCESSABLE_WORKFLOW_INVALID when the stored graph has no steps', async () => {
    const rig = newToolRig()
    const created = await rig.service.createWorkflow({ name: 'Blank' })
    if (!created.ok) throw new Error('fixture failed')
    expect(await callsOf(rig, { workflowId: created.resource.id }, noopSignal)).toMatchObject({
      ok: false,
      error: { code: 'UNPROCESSABLE_WORKFLOW_INVALID' },
    })
  })

  it('rejects arguments with neither workflowId nor workflowName as INVALID_INPUT material', () => {
    expect(WorkflowToolInputSchema.safeParse({ input: {} }).success).toBe(false)
    expect(WorkflowToolInputSchema.safeParse({ workflowId: 'w_1', wait: true }).success).toBe(true)
    expect(WorkflowToolInputSchema.safeParse({ workflowId: 'w_1', timeoutMs: 0 }).success).toBe(false)
  })
})
