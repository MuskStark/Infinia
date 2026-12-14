import type { Event } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { findRunFrame, frameLabel, makeRecord, newRig, stepFrame, CONDITIONAL, TWO_STEP } from './engine-rig.js'

// S-10 §执行语义 (card R2.8b): dependency execution, condition branches,
// concurrency and the join, failure strategies, step timeout and cancel.
// The approval-pause seam lives in engine-approval.test.ts.

describe('engine — dependency execution and result passing (E1)', () => {
  it('runs steps in dependency order and passes upstream output through templates', async () => {
    const { engine, runStore, sink, frames } = newRig()
    const record = await makeRecord(runStore, TWO_STEP, { input: { path: 'a.md' } })
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('read')?.status).toBe('completed')
    expect(fold?.steps.get('save')?.status).toBe('completed')
    expect(sink.writes).toEqual([{ path: 'copy.md', content: 'A CONTENT' }])
    // E1 event order: run.running → read running/completed → save running/completed → run.completed.
    const order = frames.map(frameLabel)
    expect(order).toEqual([
      'run:running',
      'step:read:running',
      'step:read:completed',
      'step:save:running',
      'step:save:completed',
      'run:completed',
    ])
    // The record keeps full outputs for a later resume (R15).
    const persisted = await runStore.get(record.id)
    expect(persisted?.outputs['read']).toEqual({ content: 'A CONTENT' })
    expect(persisted?.outputs['save']).toEqual({ written: 'copy.md' })
  })
})

describe('engine — condition branches (E5/E6)', () => {
  it('follows then and leaves the else side skipped with {branch:"then"} output', async () => {
    const { engine, runStore, sink, frames } = newRig()
    const record = await makeRecord(runStore, CONDITIONAL)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('cond')?.output).toEqual({ branch: 'then' })
    expect(fold?.steps.get('big')?.status).toBe('completed')
    expect(fold?.steps.get('small')?.status).toBe('skipped')
    expect(sink.writes).toEqual([{ path: 'big.txt', content: 'b' }])
    expect(stepFrame(frames, 'small', 'skipped')).toBeDefined()
  })

  it('follows else for a false predicate (E6 contains)', async () => {
    const { engine, runStore, sink } = newRig()
    const graph = {
      ...CONDITIONAL,
      nodes: CONDITIONAL.nodes.map((node) => {
        if (node.id === 'start') {
          return { ...node, inputs: [{ id: 'title', type: 'string', label: 't' }] }
        }
        return node.id === 'cond'
          ? { ...node, expr: { left: '{{input.title}}', op: 'contains', right: 'urgent' } }
          : node
      }),
    }
    const record = await makeRecord(runStore, graph, { input: { title: 'weekly report' } })
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('cond')?.output).toEqual({ branch: 'else' })
    expect(fold?.steps.get('big')?.status).toBe('skipped')
    expect(fold?.steps.get('small')?.status).toBe('completed')
    expect(sink.writes).toEqual([{ path: 'small.txt', content: 's' }])
  })

  it('fails the condition step when a side does not resolve (TEMPLATE_UNRESOLVED)', async () => {
    const { engine, runStore } = newRig()
    // `read` is a valid predecessor (compiles), but its output has no `missing`
    // member at run time — a resolution failure, not a compile diagnostic.
    const graph = {
      ...CONDITIONAL,
      nodes: CONDITIONAL.nodes.map((node) =>
        node.id === 'cond' ? { ...node, expr: { left: '{{nodes.read.output.missing}}', op: 'exists' } } : node,
      ),
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('cond')?.status).toBe('failed')
    const persisted = await runStore.get(record.id)
    expect(persisted?.error?.code).toBe('STEP_FAILED')
    expect(persisted?.error?.message).toContain('cond')
  })
})

describe('engine — runtime parameter validation (R6)', () => {
  it('fails the step with VALIDATION when a rendered param misses the tool schema', async () => {
    const { engine, runStore } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [{ id: 'n', type: 'number', label: 'n', required: true }] },
        { id: 't', type: 'tool', tool: 'needs-string', params: { text: '{{input.n}}' } },
      ],
      edges: [{ from: 'start', to: 't' }],
    }
    const record = await makeRecord(runStore, graph, { input: { n: 5 } })
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('t')?.status).toBe('failed')
    expect((await runStore.get(record.id))?.error?.message).toContain('VALIDATION')
  })
})

describe('engine — concurrency and the join (E7)', () => {
  it('runs ready steps in parallel and starts the join only after both branches completed', async () => {
    let openGate = (): void => {}
    const gate = new Promise<void>((resolve) => {
      openGate = resolve
    })
    const { engine, runStore, frames, sink } = newRig({ gate })
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'a', type: 'tool', tool: 'gated', params: { command: 'a' } },
        { id: 'b', type: 'tool', tool: 'gated', params: { command: 'b' } },
        { id: 'join', type: 'tool', tool: 'write-sink', params: { path: 'j.md', content: 'x' } },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'b' },
        { from: 'a', to: 'join' },
        { from: 'b', to: 'join' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Both branches run concurrently (no cap) and the join has not started.
    expect(sink.maxConcurrent).toBe(2)
    expect(frames.find((f) => f.type === 'run.step.updated' && f.payload.stepId === 'join')).toBeUndefined()

    openGate()
    await done

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(sink.writes).toEqual([{ path: 'j.md', content: 'x' }])
    const seqOf = (frame: Event | undefined): number => frame?.seq ?? Number.POSITIVE_INFINITY
    const joinRunning = frames.find(
      (f) => f.type === 'run.step.updated' && f.payload.stepId === 'join' && f.payload.status === 'running',
    )
    expect(seqOf(joinRunning)).toBeGreaterThan(seqOf(stepFrame(frames, 'a', 'completed')))
    expect(seqOf(joinRunning)).toBeGreaterThan(seqOf(stepFrame(frames, 'b', 'completed')))
  })

  it('honors the optional concurrency cap', async () => {
    let openGate = (): void => {}
    const gate = new Promise<void>((resolve) => {
      openGate = resolve
    })
    const { engine, runStore, sink } = newRig({ concurrency: 1, gate })
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'a', type: 'tool', tool: 'gated', params: { command: 'a' } },
        { id: 'b', type: 'tool', tool: 'gated', params: { command: 'b' } },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'b' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sink.maxConcurrent).toBe(1)
    expect(sink.calls.length).toBe(1)

    openGate()
    await done
    expect(sink.calls.length).toBe(2)
    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
  })
})

describe('engine — failure strategies (E8/E9/E10)', () => {
  it('stop (default): run failed with STEP_FAILED naming the step; downstream skipped (E8)', async () => {
    const { engine, runStore, frames } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'bad', type: 'tool', tool: 'always-fail', params: { command: 'exit 3' } },
        { id: 'after', type: 'tool', tool: 'write-sink', params: { path: 'x', content: 'x' } },
      ],
      edges: [
        { from: 'start', to: 'bad' },
        { from: 'bad', to: 'after' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('bad')?.status).toBe('failed')
    expect(fold?.steps.get('after')?.status).toBe('skipped')
    const persisted = await runStore.get(record.id)
    expect(persisted?.error).toEqual({ code: 'STEP_FAILED', message: 'step bad: exit code 3' })
    expect(fold?.finishedAt).not.toBeNull()
    expect(stepFrame(frames, 'after', 'skipped')).toBeDefined()
    expect(findRunFrame(frames, 'completed')).toBeUndefined()
  })

  it('continue: the failed step records failed, siblings run, run completes (E9)', async () => {
    const { engine, runStore, sink } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'bad', type: 'tool', tool: 'always-fail', params: { command: 'exit 3' }, onFailure: 'continue' },
        { id: 'ok', type: 'tool', tool: 'write-sink', params: { path: 'ok.txt', content: 'o' } },
        { id: 'after', type: 'tool', tool: 'write-sink', params: { path: 'a.txt', content: 'a' } },
      ],
      edges: [
        { from: 'start', to: 'bad' },
        { from: 'start', to: 'ok' },
        { from: 'bad', to: 'after' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('bad')?.status).toBe('failed')
    expect(fold?.steps.get('ok')?.status).toBe('completed')
    expect(fold?.steps.get('after')?.status).toBe('skipped')
    expect(sink.writes).toEqual([{ path: 'ok.txt', content: 'o' }])
  })

  it('goto: the error edge activates the fallback and the run completes (E10)', async () => {
    const { engine, runStore, sink } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        {
          id: 'bad',
          type: 'tool',
          tool: 'always-fail',
          params: { command: 'exit 3' },
          onFailure: { goto: 'fallback' },
        },
        { id: 'fallback', type: 'tool', tool: 'write-sink', params: { path: 'fallback.txt', content: 'r' } },
      ],
      edges: [{ from: 'start', to: 'bad' }],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('completed')
    expect(fold?.steps.get('bad')?.status).toBe('failed')
    expect(fold?.steps.get('fallback')?.status).toBe('completed')
    expect(sink.writes).toEqual([{ path: 'fallback.txt', content: 'r' }])
  })
})

describe('engine — step timeout (E11, fake clock)', () => {
  it('aborts the tool, fails the step with STEP_TIMEOUT and the run with STEP_FAILED', async () => {
    const { engine, runStore, clock, frames } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        {
          id: 'slow',
          type: 'tool',
          tool: 'hang-until-signal',
          params: { command: 'sleep 30' },
          timeoutMs: 1000,
        },
      ],
      edges: [{ from: 'start', to: 'slow' }],
    }
    const record = await makeRecord(runStore, graph)
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    clock.advance(1000)
    await done

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('failed')
    expect(fold?.steps.get('slow')?.status).toBe('failed')
    const persisted = await runStore.get(record.id)
    expect(persisted?.error?.code).toBe('STEP_FAILED')
    expect(persisted?.error?.message).toContain('slow')
    expect(stepFrame(frames, 'slow', 'running')).toBeDefined()
  })
})

describe('engine — cancel', () => {
  it('signals the running tool, marks the run cancelled and pending steps skipped', async () => {
    const { engine, runStore, sink } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'hang', type: 'tool', tool: 'hang-until-signal', params: { command: 'sleep 300' } },
        { id: 'never', type: 'tool', tool: 'write-sink', params: { path: 'n', content: 'n' } },
      ],
      edges: [
        { from: 'start', to: 'hang' },
        { from: 'hang', to: 'never' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    const done = engine.execute(record)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(sink.calls).toContain('execute')
    await engine.cancel(record.id)
    await done

    const fold = await runStore.fold(record.id)
    expect(fold?.status).toBe('cancelled')
    expect(fold?.steps.get('hang')?.status).toBe('skipped')
    expect(fold?.steps.get('never')?.status).toBe('skipped')
  })

  it('is a conflict on a finished run', async () => {
    const { engine, runStore } = newRig()
    const record = await makeRecord(runStore, TWO_STEP, { input: { path: 'a.md' } })
    await engine.execute(record)
    await expect(engine.cancel(record.id)).rejects.toMatchObject({ code: 'RUN_FINISHED_CONFLICT' })
  })
})

describe('engine — step timestamps (S-10 R24)', () => {
  it('writes startedAt on running and finishedAt on completed steps — frames and resource agree', async () => {
    const { engine, runStore, frames } = newRig()
    const record = await makeRecord(runStore, TWO_STEP, { input: { path: 'a.md' } })
    await engine.execute(record)

    const started = stepFrame(frames, 'read', 'running')
    const finished = stepFrame(frames, 'read', 'completed')
    expect(started?.payload.startedAt).toEqual(started?.ts)
    expect(finished?.payload.finishedAt).toEqual(finished?.ts)
    expect(stepFrame(frames, 'save', 'completed')?.payload.finishedAt).toBeDefined()

    const read = (await runStore.resource(record.id))?.steps.find((step) => step.stepId === 'read')
    expect(read?.startedAt).toEqual(started?.ts)
    expect(read?.finishedAt).toEqual(finished?.ts)
  })

  it('failed steps carry finishedAt; skipped and never-started steps carry neither', async () => {
    const { engine, runStore, frames } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'bad', type: 'tool', tool: 'always-fail', params: { command: 'exit 3' } },
        { id: 'after', type: 'tool', tool: 'write-sink', params: { path: 'x', content: 'x' } },
      ],
      edges: [
        { from: 'start', to: 'bad' },
        { from: 'bad', to: 'after' },
      ],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)

    expect(stepFrame(frames, 'bad', 'failed')?.payload.finishedAt).toBeDefined()
    const skipped = stepFrame(frames, 'after', 'skipped')?.payload
    expect(skipped).not.toHaveProperty('startedAt')
    expect(skipped).not.toHaveProperty('finishedAt')

    const steps = (await runStore.resource(record.id))?.steps
    const bad = steps?.find((step) => step.stepId === 'bad')
    expect(bad?.startedAt).toBeDefined()
    expect(bad?.finishedAt).toBeDefined()
    const after = steps?.find((step) => step.stepId === 'after')
    expect(after?.startedAt).toBeUndefined()
    expect(after?.finishedAt).toBeUndefined()
  })
})

describe('engine — every frame stays a valid protocol event', () => {
  it('run-log frames parse and carry the run envelope (sessionId=runId, turnId=null)', async () => {
    const { engine, runStore, store } = newRig()
    const graph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'bad', type: 'tool', tool: 'always-fail', params: { command: 'x' }, onFailure: { goto: 'fb' } },
        { id: 'fb', type: 'tool', tool: 'write-sink', params: { path: 'f', content: 'f' } },
      ],
      edges: [{ from: 'start', to: 'bad' }],
    }
    const record = await makeRecord(runStore, graph)
    await engine.execute(record)
    const frames = await store.read(record.id)
    expect(frames.length).toBeGreaterThan(4)
    // Run logs carry run/step/approval frames only (S-10 E1 event order; the
    // `workflow` tool's tool.call frames live in the session log, E16).
    const allowed = ['run.updated', 'run.step.updated', 'approval.requested', 'approval.resolved']
    for (const frame of frames) {
      expect(allowed).toContain(frame.type)
      expect(frame.sessionId).toBe(record.id)
      expect(frame.turnId).toBeNull()
    }
  })
})
