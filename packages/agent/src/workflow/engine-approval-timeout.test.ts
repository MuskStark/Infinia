import { describe, expect, it } from 'vitest'

import { findRunFrame, makeRecord, newRig, stepFrame } from './engine-rig.js'

// S-10 R23〔2026-12-14 补〕, card W1: a run approval no one settles resolves
// itself as `{decision:'deny', by:'timeout'}` after the injected budget —
// the fail-closed shape of the S-03 broker — failing the step
// `PERMISSION_DENIED` and applying `onFailure` exactly like a user deny.
// allow/deny settle immediately and clear the timer; a run cancel clears
// every pending timer, so no late frame lands after the run is terminal.
// Timing goes through the rig's FakeClock — no real 120 s sleeps.

const ASK_GRAPH = {
  nodes: [
    { id: 'start', type: 'start', inputs: [] },
    { id: 'cmd', type: 'tool', tool: 'exec-ok', params: { command: 'deploy.sh' } },
  ],
  edges: [{ from: 'start', to: 'cmd' }],
}

async function pauseForApproval(rig: ReturnType<typeof newRig>, graph: unknown): Promise<string> {
  const record = await makeRecord(rig.runStore, graph, { sandbox: 'read-only' })
  void rig.engine.execute(record)
  await new Promise((resolve) => setTimeout(resolve, 10))
  const fold = await rig.runStore.fold(record.id)
  expect(fold?.status).toBe('awaiting-approval')
  expect(rig.frames.find((frame) => frame.type === 'approval.requested')).toBeDefined()
  expect(rig.clock.pendingTimerCount()).toBe(1)
  return record.id
}

describe('engine — approval timeout (S-10 R23)', () => {
  it('resolves an unanswered approval as deny/timeout after the injected budget', async () => {
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const runId = await pauseForApproval(rig, ASK_GRAPH)

    rig.clock.advance(4999)
    await new Promise((resolve) => setTimeout(resolve, 10))
    // One tick short: still waiting, nothing settled.
    expect(rig.frames.find((frame) => frame.type === 'approval.resolved')).toBeUndefined()

    rig.clock.advance(1)
    await new Promise((resolve) => setTimeout(resolve, 20))

    const resolved = rig.frames.find((frame) => frame.type === 'approval.resolved')
    expect(resolved).toMatchObject({ payload: { decision: 'deny', by: 'timeout' } })
    // The step failed PERMISSION_DENIED and the failure strategy (default stop) applied.
    expect(stepFrame(rig.frames, 'cmd', 'failed')).toBeDefined()
    const fold = await rig.runStore.fold(runId)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('cmd')?.status).toBe('failed')
    const persisted = await rig.runStore.get(runId)
    expect(persisted?.error?.code).toBe('STEP_FAILED')
    expect(persisted?.error?.message).toContain('PERMISSION_DENIED')
    expect(persisted?.error?.message).toContain('timed out')
    // The tool never ran.
    expect(rig.sink.calls).not.toContain('execute')
    // With no other approval pending the run went back to running before failing.
    const resolvedIndex = rig.frames.findIndex((frame) => frame.type === 'approval.resolved')
    expect(
      rig.frames.findIndex(
        (frame, index) =>
          index > resolvedIndex && frame.type === 'run.updated' && frame.payload.status === 'running',
      ),
    ).toBeGreaterThan(resolvedIndex)
    // The timer is gone.
    expect(rig.clock.pendingTimerCount()).toBe(0)
  })

  it('applies onFailure:{goto} exactly like a deny — the fallback runs and completes', async () => {
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        {
          id: 'cmd',
          type: 'tool',
          tool: 'exec-ok',
          params: { command: 'deploy.sh' },
          onFailure: { goto: 'fallback' },
        },
        // A read-effect fallback: it must run without a second approval under
        // the read-only sandbox (a write fallback would be denied outright).
        { id: 'fallback', type: 'tool', tool: 'read-source', params: { path: 'a.md' } },
      ],
      edges: [{ from: 'start', to: 'cmd' }],
    }
    const runId = await pauseForApproval(rig, graph)
    rig.clock.advance(5000)
    await new Promise((resolve) => setTimeout(resolve, 20))

    const fold = await rig.runStore.fold(runId)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('cmd')?.status).toBe('failed')
    expect(fold?.steps.get('fallback')?.status).toBe('completed')
    expect(fold?.steps.get('fallback')?.output).toEqual({ content: 'A CONTENT' })
  })

  it('allow-once ends the wait immediately and leaves no timer behind', async () => {
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const record = await makeRecord(rig.runStore, ASK_GRAPH, { sandbox: 'read-only' })
    const done = rig.engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await rig.engine.resumeAfterApproval(record.id, 'cmd', 'allow-once')
    await done

    rig.clock.advance(5000)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const resolved = rig.frames.filter((frame) => frame.type === 'approval.resolved')
    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({ payload: { decision: 'allow-once', by: 'user' } })
    expect((await rig.runStore.fold(record.id))?.status).toBe('completed')
    expect(rig.clock.pendingTimerCount()).toBe(0)
  })

  it('deny ends the wait immediately and leaves no timer behind', async () => {
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const record = await makeRecord(rig.runStore, ASK_GRAPH, { sandbox: 'read-only' })
    const done = rig.engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await rig.engine.resumeAfterApproval(record.id, 'cmd', 'deny')
    await done

    rig.clock.advance(5000)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const resolved = rig.frames.filter((frame) => frame.type === 'approval.resolved')
    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({ payload: { decision: 'deny', by: 'user' } })
    expect((await rig.runStore.fold(record.id))?.status).toBe('failed')
    expect(rig.clock.pendingTimerCount()).toBe(0)
  })

  it('run cancel clears every pending timer — no late frame after the terminal state', async () => {
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const runId = await pauseForApproval(rig, ASK_GRAPH)

    await rig.engine.cancel(runId)
    expect(rig.clock.pendingTimerCount()).toBe(0)
    // The cancel's own frames (resolved-cancel, skipped, cancelled) are already in.
    const framesAtCancel = rig.frames.length
    rig.clock.advance(5000)
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(rig.frames.length).toBe(framesAtCancel)
    expect((await rig.runStore.fold(runId))?.status).toBe('cancelled')
    const resolved = rig.frames.filter((frame) => frame.type === 'approval.resolved')
    expect(resolved.every((frame) => frame.payload.by !== 'timeout')).toBe(true)
  })

  it('defaults to the 120 000 ms budget (S-10 R23 / S-03 broker default)', async () => {
    const rig = newRig()
    const runId = await pauseForApproval(rig, ASK_GRAPH)

    rig.clock.advance(119_999)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(rig.frames.find((frame) => frame.type === 'approval.resolved')).toBeUndefined()

    rig.clock.advance(1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(rig.frames.find((frame) => frame.type === 'approval.resolved')).toMatchObject({
      payload: { decision: 'deny', by: 'timeout' },
    })
    expect((await rig.runStore.fold(runId))?.status).toBe('failed')
    expect(rig.clock.pendingTimerCount()).toBe(0)
  })

  it('two ask steps timing out in one tick: both approvals resolve timeout and the run fails', async () => {
    // Both budgets share one deadline, so one `advance` settles both; the
    // equal-deadline collapse interleaves the resolutions, and `a`'s stop
    // strategy closes the run while `b`'s resolution is still in flight —
    // the closing sweep records `b` skipped (S-10 收尾规则), which is the
    // deterministic arbitration for this tick.
    const rig = newRig({ approvalTimeoutMs: 5000 })
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'a', type: 'tool', tool: 'exec-ok', params: { command: 'a.sh' } },
        { id: 'b', type: 'tool', tool: 'exec-ok', params: { command: 'b.sh' } },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'b' },
      ],
    }
    const record = await makeRecord(rig.runStore, graph, { sandbox: 'read-only' })
    void rig.engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(rig.clock.pendingTimerCount()).toBe(2)

    rig.clock.advance(5000)
    await new Promise((resolve) => setTimeout(resolve, 20))

    const resolved = rig.frames.filter((frame) => frame.type === 'approval.resolved')
    expect(resolved).toHaveLength(2)
    expect(resolved.every((frame) => frame.payload.by === 'timeout')).toBe(true)
    const fold = await rig.runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('a')?.status).toBe('failed')
    expect(fold?.steps.get('b')?.status).toBe('skipped')
    expect(rig.sink.calls).not.toContain('execute')
    expect(rig.clock.pendingTimerCount()).toBe(0)
    expect(findRunFrame(rig.frames, 'completed')).toBeUndefined()
  })
})
