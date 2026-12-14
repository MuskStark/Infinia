import {
  FakeClock,
  FakeExecPort,
  FakeFsPort,
  FakeHttpPort,
  FakeStorePort,
  type Event,
  type Run,
  type WorkflowGraph,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { NotificationService } from '../notifications/service.js'
import type { Capability } from '../permission/index.js'
import { ToolRegistry } from '../tools/registry.js'
import type { Tool, ToolContext, ToolResult } from '../tools/types.js'
import { WorkflowService } from '../workflow/runner-service.js'
import type { WorkflowServiceDeps } from '../workflow/runner-service.js'
import { ScheduleService } from './schedule-service.js'

// S-11 acceptance (card R2.9): schedule-triggered runs go through the real
// WorkflowService/engine — ① a delivery runs to `completed`, and ③ a step
// timeout fails the run, which produces the unattended failure notification
// (E8: audit stays `started`, one `error` notification with the run id).

interface EngineRig {
  workflows: WorkflowService
  schedules: ScheduleService
  clock: FakeClock
  notifications: NotificationService
  frames: Event[]
}

async function engineRig(): Promise<EngineRig> {
  const store = new FakeStorePort()
  const clock = new FakeClock(Date.now())
  const registry = new ToolRegistry()
  const register = (
    name: string,
    capability: Capability,
    schema: z.ZodType<{ path?: string; command?: string }>,
    execute: (input: { path?: string; command?: string }, ctx: ToolContext) => Promise<ToolResult>,
  ): void => {
    const tool: Tool<{ path?: string; command?: string }> = {
      name,
      description: name,
      inputSchema: schema,
      capability,
      execute,
    }
    registry.register(tool)
  }
  register('probe-read', { effect: 'read', scope: 'workspace' }, z.object({ path: z.string() }), async (input) => ({
    ok: true,
    output: { content: `X ${input.path}` },
  }))
  // Hangs until the engine's abort (timeout/cancel) arrives — the engine-rig
  // pattern that makes step timeouts observable under the fake clock.
  register(
    'hang-until-signal',
    { effect: 'execute', scope: 'workspace' },
    z.object({ command: z.string() }),
    (_input, ctx) =>
      new Promise<ToolResult>((resolve) => {
        const onAbort = (): void => resolve({ ok: true, output: null })
        if (ctx.signal.aborted) {
          onAbort()
          return
        }
        ctx.signal.addEventListener('abort', onAbort, { once: true })
      }),
  )
  const notifications = new NotificationService({ store, clock })
  const frames: Event[] = []
  const schedulesHolder: { current: ScheduleService | null } = { current: null }
  const deps: WorkflowServiceDeps = {
    store,
    clock,
    registry,
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store },
    workspaceRoot: '/ws',
    defaultSandbox: 'workspace-write',
    // The composition-root wiring this card documents: run frames feed the
    // schedule domain's unattended notification seam. All runs in this rig
    // are schedule-triggered, so the trigger is a constant here.
    onFrame: (_runId, frame) => {
      frames.push(frame)
      void schedulesHolder.current?.onRunEvent(frame, 'schedule')
    },
    onApprovalRequired: (_runId, frame) => {
      frames.push(frame)
      void schedulesHolder.current?.onRunEvent(frame, 'schedule')
    },
  }
  const workflows = new WorkflowService(deps)
  const schedules = new ScheduleService({
    store,
    clock,
    // The host fan-out for global frames (notification.created).
    onFrame: (event) => frames.push(event),
    workflows: {
      exists: async (id) => {
        try {
          await workflows.getWorkflow(id)
          return true
        } catch {
          return false
        }
      },
      getRun: async (id) => {
        try {
          return await workflows.getRun(id)
        } catch {
          return null
        }
      },
      startRunForTrigger: (request) => workflows.startRunForTrigger(request),
    },
    notifications,
  })
  schedulesHolder.current = schedules
  return { workflows, schedules, clock, notifications, frames }
}

async function untilTerminal(workflows: WorkflowService, runId: string): Promise<Run> {
  for (let i = 0; i < 200; i += 1) {
    const run = await workflows.getRun(runId)
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') return run
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('run did not settle')
}

/** Delivers whatever is due at the clock's current moment. */
async function beat(schedules: ScheduleService, clock: FakeClock): Promise<void> {
  for (const due of await schedules.dueSchedules(clock.now())) {
    await schedules.deliver(due)
    await schedules.advanceAfterFire(due.id, clock.now())
  }
}

const REPORT_GRAPH: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: 'p', required: true }] },
    { id: 'read', type: 'tool', tool: 'probe-read', params: { path: '{{input.path}}' } },
  ],
  edges: [{ from: 'start', to: 'read' }],
}

describe('schedule delivery through the real engine', () => {
  it('acceptance ①: run → complete triggered by the scheduler', async () => {
    const { workflows, schedules, clock } = await engineRig()
    const created = await workflows.createWorkflow({ name: 'report', graph: REPORT_GRAPH })
    if (!created.ok) throw new Error('workflow failed to compile')
    const result = await schedules.createSchedule({
      name: 'hourly',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: created.resource.id,
      input: { path: 'a.md' },
    })
    if (!result.ok) throw new Error('schedule failed to create')
    clock.advance(3_600_000) // the schedule's first beat
    await beat(schedules, clock)
    const runs = await workflows.listRuns(created.resource.id, { limit: 10 })
    expect(runs.items).toHaveLength(1)
    expect(runs.items[0]?.trigger).toBe('schedule')
    const runId = runs.items[0]?.id
    if (runId === undefined) throw new Error('no run started')
    const finished = await untilTerminal(workflows, runId)
    expect(finished.status).toBe('completed')
    const deliveries = await schedules.listDeliveries()
    expect(deliveries.items[0]?.outcome).toBe('started')
    expect(deliveries.items[0]?.runId).toBe(runId)
  })

  it('acceptance ③: a schedule-triggered step timeout fails the run and notifies once', async () => {
    const { workflows, schedules, clock, notifications, frames } = await engineRig()
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'slow', type: 'tool', tool: 'hang-until-signal', params: { command: 'sleep 30' }, timeoutMs: 500 },
      ],
      edges: [{ from: 'start', to: 'slow' }],
    }
    const created = await workflows.createWorkflow({ name: 'nightly', graph })
    if (!created.ok) throw new Error('workflow failed to compile')
    const result = await schedules.createSchedule({
      name: 'nightly',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: created.resource.id,
      // full-access so the execute step runs instead of pausing for approval.
      sandbox: 'full-access',
    })
    if (!result.ok) throw new Error('schedule failed to create')
    clock.advance(3_600_000)
    await beat(schedules, clock)
    const runs = await workflows.listRuns(created.resource.id, { limit: 10 })
    const runId = runs.items[0]?.id
    if (runId === undefined) throw new Error('no run started')
    await new Promise((resolve) => setTimeout(resolve, 10)) // let the tool start
    clock.advance(500) // the step deadline
    const finished = await untilTerminal(workflows, runId)
    expect(finished.status).toBe('failed')
    expect(finished.error?.code).toBe('STEP_FAILED')
    // E8: one error notification carrying the run id; the audit stays "started".
    const created0 = await notifications.list()
    expect(created0.items).toHaveLength(1)
    expect(created0.items[0]?.level).toBe('error')
    expect(created0.items[0]?.title).toBe('Run failed')
    expect(created0.items[0]?.body).toContain(runId)
    expect(frames.some((frame) => frame.type === 'notification.created')).toBe(true)
    const deliveries = await schedules.listDeliveries()
    expect(deliveries.items[0]?.outcome).toBe('started')
    expect(deliveries.items[0]?.runId).toBe(runId)
  })
})
