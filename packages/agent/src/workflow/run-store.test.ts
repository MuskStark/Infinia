import { EventSchema, FakeClock, RunSchema } from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { FakeStorePort } from '@infinia/v2-protocol'

import { compileWorkflow } from './compile.js'
import { WorkflowRunStore } from './run-store.js'
import type { WorkflowRunRecord } from './run-store.js'

// S-10 §运行记录持久化 (card R2.8b): records under `runs/item/`, an ordered
// per-workflow index, frames appended to a run-id-keyed log, the Run resource
// folded from log + record, and the restart recovery marking interrupted
// runs failed (E17).

function planOf(graph: unknown) {
  const compiled = compileWorkflow(graph)
  if (!compiled.ok) throw new Error(`fixture graph failed to compile: ${compiled.errors[0]?.code}`)
  return compiled.plan
}

const SMALL_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'a', type: 'tool', tool: 't', params: {} },
    { id: 'b', type: 'tool', tool: 't', params: {} },
  ],
  edges: [
    { from: 'start', to: 'a' },
    { from: 'a', to: 'b' },
  ],
}

async function recordOf(runStore: WorkflowRunStore, overrides: Partial<WorkflowRunRecord> = {}): Promise<WorkflowRunRecord> {
  const record: WorkflowRunRecord = {
    id: overrides.id ?? `r_${Math.random().toString(36).slice(2, 8)}`,
    workflowId: overrides.workflowId ?? 'w_1',
    input: overrides.input ?? {},
    sandbox: overrides.sandbox ?? 'workspace-write',
    trigger: overrides.trigger ?? 'manual',
    plan: overrides.plan ?? planOf(SMALL_GRAPH),
    startedAt: overrides.startedAt ?? '2026-12-03T08:00:00.000Z',
    ...(overrides.resumedFrom !== undefined ? { resumedFrom: overrides.resumedFrom } : {}),
    outputs: overrides.outputs ?? {},
    ...(overrides.error !== undefined ? { error: overrides.error } : {}),
  }
  await runStore.create(record)
  return record
}

describe('WorkflowRunStore — record keys and the per-workflow index', () => {
  it('persists records under runs/item/ and indexes them per workflow in start order', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    const a = await recordOf(runStore, { id: 'r_a', workflowId: 'w_1' })
    const b = await recordOf(runStore, { id: 'r_b', workflowId: 'w_1' })
    await recordOf(runStore, { id: 'r_c', workflowId: 'w_2' })

    expect(await store.get('runs/item/r_a')).not.toBeNull()
    const index = await store.list('runs/by-workflow/w_1/')
    expect(index).toHaveLength(2)
    // 20-digit zero-padded sequence numbers keep key order = start order.
    expect(index[0]).toMatch(/^runs\/by-workflow\/w_1\/\d{20}$/)
    expect(await runStore.runIdsOfWorkflow('w_1')).toEqual(['r_a', 'r_b'])
    expect(await runStore.runIdsOfWorkflow('w_2')).toEqual(['r_c'])
    expect(await runStore.get('r_b')).toMatchObject({ id: 'r_b', workflowId: 'w_1' })
    expect(await runStore.get('r_missing')).toBeNull()
  })

  it('keeps every protocol trigger on a stored record round trip (S-11 R17: webhook)', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    await recordOf(runStore, { id: 'r_hook', trigger: 'webhook' })
    await recordOf(runStore, { id: 'r_sched', trigger: 'schedule' })
    expect((await runStore.get('r_hook'))?.trigger).toBe('webhook')
    expect((await runStore.get('r_sched'))?.trigger).toBe('schedule')
  })

  it('numbers concurrent creates through the atomic counter, never a key-count race (S-10 R31〔2026-12-29 补 · 安全审查〕)', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    // Eight concurrent creates of one workflow: the index keys are 20-digit
    // seqs 1..8 with no collision, and the counter key (outside the index
    // prefix) advanced by exactly 8.
    await Promise.all(
      Array.from({ length: 8 }, (_, i) => recordOf(runStore, { id: `r_${i}`, workflowId: 'w_1' })),
    )
    const index = await store.list('runs/by-workflow/w_1/')
    expect(index).toHaveLength(8)
    expect(await runStore.runIdsOfWorkflow('w_1')).toHaveLength(8)
    expect(await store.get('runs/by-workflow/w_1')).toBe(8)
    // A second workflow counts independently, starting at 1.
    await recordOf(runStore, { id: 'r_other', workflowId: 'w_2' })
    expect(await store.get('runs/by-workflow/w_2')).toBe(1)
  })
})

describe('WorkflowRunStore — frames and the fold', () => {
  it('appends frames with per-run monotonic seq and folds status, steps and timestamps', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(1000)
    const runStore = new WorkflowRunStore({ store, clock })
    const record = await recordOf(runStore)

    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'running' },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:01.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: record.id, stepId: 'a', status: 'completed', output: { n: 1 } },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:02.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'completed' },
    })

    const frames = await runStore.frames(record.id)
    expect(frames.map((f) => f.seq)).toEqual([1, 2, 3])

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.startedAt).toBe('2026-12-03T08:00:00.000Z')
    expect(fold?.finishedAt).toBe('2026-12-03T08:00:02.000Z')
    expect(fold?.steps.get('a')).toEqual({ status: 'completed', output: { n: 1 } })
    expect(fold?.steps.get('b')).toEqual({ status: 'pending' })
    expect(fold?.currentStep).toBeNull()
  })

  it('folds awaiting-approval with the current step and keeps later step frames', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    const record = await recordOf(runStore)
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'running', currentStep: 'a' },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:01.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'awaiting-approval', currentStep: 'a' },
    })

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('awaiting-approval')
    expect(fold?.currentStep).toBe('a')
    expect(fold?.finishedAt).toBeNull()
  })

  it('folds an unknown run as null', async () => {
    const runStore = new WorkflowRunStore({ store: new FakeStorePort(), clock: new FakeClock() })
    expect(await runStore.fold('r_none')).toBeNull()
  })
})

describe('WorkflowRunStore — the Run resource projection', () => {
  it('merges record fields with the folded log and validates against RunSchema', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    const record = await recordOf(runStore, {
      id: 'r_res',
      input: { path: 'a.md' },
      resumedFrom: 'r_src',
      error: { code: 'STEP_FAILED', message: 'step b: boom' },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'running' },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:01.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: record.id, stepId: 'a', status: 'completed', output: { ok: true } },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:02.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: record.id, stepId: 'b', status: 'failed' },
    })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:03.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'failed' },
    })

    const run = await runStore.resource(record.id)
    expect(run).not.toBeNull()
    const parsed = RunSchema.safeParse(run)
    expect(parsed.success).toBe(true)
    expect(run).toMatchObject({
      id: 'r_res',
      workflowId: 'w_1',
      status: 'failed',
      sandbox: 'workspace-write',
      trigger: 'manual',
      resumedFrom: 'r_src',
      error: { code: 'STEP_FAILED', message: 'step b: boom' },
      startedAt: '2026-12-03T08:00:00.000Z',
      finishedAt: '2026-12-03T08:00:03.000Z',
    })
    // Steps follow plan order; failed carries no output (S-10 event table).
    expect(run?.steps).toEqual([
      { stepId: 'a', status: 'completed', output: { ok: true } },
      { stepId: 'b', status: 'failed' },
    ])
  })
})

describe('WorkflowRunStore — restart recovery (E17)', () => {
  it('marks non-terminal runs failed/INTERRUPTED with non-completed steps skipped', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })

    // Interrupted run: step a completed, step b was running when the process died.
    const interrupted = await recordOf(runStore, { id: 'r_int' })
    await runStore.appendFrame(interrupted.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: interrupted.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: interrupted.id, status: 'running' },
    })
    await runStore.appendFrame(interrupted.id, {
      ts: '2026-12-03T08:00:01.000Z',
      sessionId: interrupted.id,
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: interrupted.id, stepId: 'a', status: 'completed', output: { v: 1 } },
    })
    await runStore.appendFrame(interrupted.id, {
      ts: '2026-12-03T08:00:02.000Z',
      sessionId: interrupted.id,
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: interrupted.id, stepId: 'b', status: 'running' },
    })

    // A finished run and an awaiting-approval run share the data directory.
    const finished = await recordOf(runStore, { id: 'r_fin' })
    await runStore.appendFrame(finished.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: finished.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: finished.id, status: 'running' },
    })
    await runStore.appendFrame(finished.id, {
      ts: '2026-12-03T08:00:01.000Z',
      sessionId: finished.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: finished.id, status: 'completed' },
    })
    const awaiting = await recordOf(runStore, { id: 'r_app' })
    await runStore.appendFrame(awaiting.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: awaiting.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: awaiting.id, status: 'running' },
    })

    const marked = await runStore.recover()
    expect(marked.sort()).toEqual(['r_app', 'r_int'])

    const intFold = await runStore.fold('r_int')
    expect(intFold?.status).toBe('failed')
    expect(intFold?.steps.get('a')?.status).toBe('completed')
    expect(intFold?.steps.get('b')?.status).toBe('skipped')
    expect((await runStore.get('r_int'))?.error).toEqual({
      code: 'INTERRUPTED',
      message: expect.stringContaining('restart'),
    })

    const appFold = await runStore.fold('r_app')
    expect(appFold?.status).toBe('failed')
    expect(appFold?.steps.get('a')?.status).toBe('skipped')

    // Finished records stay untouched and a second recovery is a no-op.
    expect((await runStore.fold('r_fin'))?.status).toBe('completed')
    expect(await runStore.recover()).toEqual([])
  })

  it('recovery frames are valid protocol events', async () => {
    const store = new FakeStorePort()
    const runStore = new WorkflowRunStore({ store, clock: new FakeClock() })
    const record = await recordOf(runStore, { id: 'r_x' })
    await runStore.appendFrame(record.id, {
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: record.id,
      turnId: null,
      type: 'run.updated',
      payload: { runId: record.id, status: 'running' },
    })
    await runStore.recover()
    const frames: Event[] = await store.read(record.id)
    for (const frame of frames) {
      expect(EventSchema.safeParse(frame).success).toBe(true)
    }
    expect(frames.filter((f) => f.type === 'run.step.updated').map((f) => (f.payload as { status: string }).status)).toEqual([
      'skipped',
      'skipped',
    ])
    expect(frames.at(-1)?.type).toBe('run.updated')
  })
})
