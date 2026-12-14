import { describe, expect, it } from 'vitest'

import { findRunFrame, makeRecord, newRig, TWO_STEP } from './engine-rig.js'

// S-10 §审批暂停 (card R2.8b): a step whose tool verdict is `ask` under the
// run's sandbox suspends the run in `awaiting-approval`, hands the
// `approval.requested` frame to the injected callback and stays put until
// `resumeAfterApproval` settles it. The full negotiation wiring (broker,
// HTTP resolve route) is the next card's job.

describe('engine — approval pause seam (E12/E13 shape)', () => {
  it('pauses before an ask step, hands out approval.requested and resumes on allow', async () => {
    const { engine, runStore, frames, sink } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'cmd', type: 'tool', tool: 'exec-ok', params: { command: 'deploy.sh' } },
      ],
      edges: [{ from: 'start', to: 'cmd' }],
    }
    const record = await makeRecord(runStore, graph, { sandbox: 'read-only' })
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    // The run is suspended awaiting approval; the step is running; the tool has NOT run.
    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('awaiting-approval')
    expect(sink.calls).not.toContain('execute')
    const requested = frames.find((f) => f.type === 'approval.requested')
    expect(requested).toBeDefined()
    expect(requested?.payload).toMatchObject({ title: 'Run exec-ok', command: 'deploy.sh' })
    expect(requested?.sessionId).toBe(record.id)
    expect(requested?.turnId).toBeNull()
    const awaiting = findRunFrame(frames, 'awaiting-approval')
    expect(awaiting?.payload.currentStep).toBe('cmd')

    await engine.resumeAfterApproval(record.id, 'cmd', 'allow-once')
    await done
    const after = await runStore.fold(record.id)
    expect(after?.status).toBe('completed')
    expect(after?.steps.get('cmd')?.status).toBe('completed')
    expect(frames.find((f) => f.type === 'approval.resolved')).toMatchObject({
      payload: { decision: 'allow-once', by: 'user' },
    })
    expect(findRunFrame(frames, 'running')).toBeDefined()
  })

  it('deny: the step fails PERMISSION_DENIED and the failure strategy applies', async () => {
    const { engine, runStore, frames, sink } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'cmd', type: 'tool', tool: 'hang-until-signal', params: { command: 'deploy.sh' } },
        { id: 'after', type: 'tool', tool: 'write-sink', params: { path: 'x', content: 'x' } },
      ],
      edges: [
        { from: 'start', to: 'cmd' },
        { from: 'cmd', to: 'after' },
      ],
    }
    const record = await makeRecord(runStore, graph, { sandbox: 'read-only' })
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await engine.resumeAfterApproval(record.id, 'cmd', 'deny')
    await done

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('cmd')?.status).toBe('failed')
    expect(fold?.steps.get('after')?.status).toBe('skipped')
    expect((await runStore.get(record.id))?.error?.message).toContain('PERMISSION_DENIED')
    expect(frames.find((f) => f.type === 'approval.resolved')).toMatchObject({
      payload: { decision: 'deny', by: 'user' },
    })
    expect(sink.calls).not.toContain('execute')
  })

  it('rejects a resume when no approval is pending for the run/step', async () => {
    const { engine, runStore } = newRig()
    const record = await makeRecord(runStore, TWO_STEP, { input: { path: 'a.md' } })
    await engine.execute(record)
    await expect(engine.resumeAfterApproval(record.id, 'read', 'allow-once')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
    await expect(engine.resumeAfterApproval('r_missing', 'x', 'deny')).rejects.toMatchObject({
      code: 'APPROVAL_NOT_FOUND',
    })
  })
})
