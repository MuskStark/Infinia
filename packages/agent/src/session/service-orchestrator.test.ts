import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { FakeToolRunner, waitFor } from '../turn/testing.js'
import {
  createRig,
  fullInput,
  modelSession,
  ofType,
  plainScript,
  seed,
  toolScript,
  T0_MS,
} from './orchestrator-rig.js'
import { e2Frames } from './testing.js'

/**
 * Session orchestration: lifecycle, the S-01 turn entries (E1–E4, E6, E7,
 * E18), the R16 queue management and cancellation.
 */

describe('SessionService lifecycle (S-04 E1, E12)', () => {
  it('E1: createSession appends exactly one session.created frame and publishes it', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    const state = await rig.service.createSession()
    expect(state.id).toBe('s_1')
    expect(state.status).toBe('idle')
    expect(rig.published).toEqual([
      { seq: 1, ts: '2026-12-02T08:00:00.000Z', sessionId: 's_1', turnId: null, type: 'session.created', payload: { sessionId: 's_1' } },
    ])
    const lines = rig.store.rawLog('s_1').split('\n').filter((line) => line.length > 0)
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] as string)).toEqual({
      seq: 1,
      ts: '2026-12-02T08:00:00.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.created',
      payload: { sessionId: 's_1' },
    })
    expect(rig.service.list()).toHaveLength(1)
  })

  it('E12: after a restart the seq counter continues from the log maximum', async () => {
    const rig = await createRig()
    await seed(rig, e2Frames())
    const state = await rig.service.attach('s_1')
    expect(state.lastSeq).toBe(7)
    await rig.service.update('s_1', { title: '新标题' })
    const last = rig.published.at(-1)
    expect(last).toMatchObject({ seq: 8, type: 'session.updated', payload: { patch: { title: '新标题' } } })
  })

  it('unknown ids raise SESSION_NOT_FOUND; remove publishes and drops the log', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    await rig.service.createSession()
    expect(() => rig.service.get('s_missing')).toThrowError(
      expect.objectContaining({ code: 'SESSION_NOT_FOUND' }),
    )
    await expect(rig.service.attach('s_missing')).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await rig.service.remove('s_1')
    const removed = rig.published.at(-1)
    expect(removed).toMatchObject({ seq: 2, type: 'session.deleted', payload: { sessionId: 's_1' } })
    expect(() => rig.service.get('s_1')).toThrowError(
      expect.objectContaining({ code: 'SESSION_NOT_FOUND' }),
    )
    expect(rig.store.rawLog('s_1')).toBe('')
  })

  it('update with an empty patch writes no frame; list sorts pinned first', async () => {
    const rig = await createRig()
    const first = await rig.service.createSession()
    const second = await rig.service.createSession()
    const before = rig.published.length
    await rig.service.update(first.id, {})
    expect(rig.published.length).toBe(before)
    await rig.service.update(second.id, { pinned: true })
    expect(rig.service.list().map((state) => state.id)).toEqual([second.id, first.id])
    expect(rig.service.list()[0]?.pinned).toBe(true)
  })
})

describe('SessionService turns (S-01 E1–E4, E6, E7, E18)', () => {
  it('E2/E3: the input is carried verbatim and frames are appended then published with seq', async () => {
    const rig = await createRig({
      scripts: [
        {
          startAt: T0_MS + 100,
          steps: [
            { at: T0_MS + 200, event: { type: 'text.delta', delta: '这个仓库是' } },
            { at: T0_MS + 300, event: { type: 'text.delta', delta: '一个本地优先的工作台。' } },
            { at: T0_MS + 300, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, fullInput())
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(rig.published[0]?.type).toBe('session.created')
    expect(rig.published[1]?.type).toBe('session.updated')
    // R27〔2026-12-03 补〕: the untitled session takes its title before turn.started.
    expect(rig.published[2]).toMatchObject({
      seq: 3,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch: { title: '总结这份文档' } },
    })
    expect(rig.published[3]).toMatchObject({
      seq: 4,
      sessionId,
      turnId: started.turnId,
      payload: { turnId: started.turnId, input: fullInput() },
    })
    const completed = rig.published.at(-1)
    expect(completed).toMatchObject({
      type: 'turn.completed',
      payload: {
        turnId: started.turnId,
        usage: { inputTokens: expect.any(Number), outputTokens: expect.any(Number) },
        durationMs: expect.any(Number),
      },
    })
    expect(rig.service.get(sessionId).status).toBe('idle')
    // Append order = publish order = seq order (S-04 R2).
    rig.published.forEach((event, index) => {
      expect(event.seq).toBe(index + 1)
    })
  })

  it('E4: a second start while busy is SESSION_BUSY with no new frame', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '第一条' })
    await expect(rig.service.startTurn(sessionId, { text: '再来一条' })).rejects.toThrowError(
      expect.objectContaining({ code: 'SESSION_BUSY' }),
    )
    await started.done
    expect(ofType(rig.published, 'turn.started')).toHaveLength(1)
  })

  it('E18: steer/queue while idle is UNPROCESSABLE_SESSION_IDLE', async () => {
    const rig = await createRig()
    const sessionId = await rig.service.createSession().then((state) => state.id)
    await expect(rig.service.steer(sessionId, { text: '插队' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNPROCESSABLE_SESSION_IDLE' }),
    )
    await expect(rig.service.queue(sessionId, { text: '排队' })).rejects.toThrowError(
      expect.objectContaining({ code: 'UNPROCESSABLE_SESSION_IDLE' }),
    )
    expect(rig.published).toHaveLength(1)
  })

  it('E6/E7: queue positions 1 and 2, then the lowest position dequeues after the terminal', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200), plainScript(T0_MS + 300)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '起点' })
    expect(await rig.service.queue(sessionId, { text: '排队一' })).toEqual({ turnId: 't_2', position: 1 })
    expect(await rig.service.queue(sessionId, { text: '排队二' })).toEqual({ turnId: 't_3', position: 2 })
    await started.done
    await waitFor(() => ofType(rig.published, 'turn.completed').length === 3)
    expect(ofType(rig.published, 'turn.queued').map((event) => [event.payload.turnId, event.payload.position])).toEqual([
      ['t_2', 1],
      ['t_3', 2],
    ])
    const second = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_2')
    expect(second).toMatchObject({ payload: { turnId: 't_2', input: { text: '排队一' } } })
    const types = rig.published.map((event) => `${event.type}:${event.turnId ?? ''}`)
    expect(types.indexOf('turn.started:t_2')).toBe(types.indexOf('turn.completed:t_1') + 1)
    expect(rig.service.get(sessionId).queue).toEqual([])
  })
})

describe('SessionService queue management (S-01 R16, E8)', () => {
  it('E8: dropping the first queued item re-positions the rest and re-issues turn.queued', async () => {
    const runner = new FakeToolRunner(new FakeClock(T0_MS), [{ hold: true }])
    const rig = await createRig({
      runner,
      scripts: [toolScript(T0_MS + 100, 'c_1'), plainScript(T0_MS + 500), plainScript(T0_MS + 600)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '起点' })
    await waitFor(() => runner.calls.length === 1)
    await rig.service.queue(sessionId, { text: '排队一' })
    await rig.service.queue(sessionId, { text: '排队二' })
    rig.service.dropQueuedTurn(sessionId, 't_2')
    await waitFor(() =>
      ofType(rig.published, 'turn.queued').some((event) => event.payload.turnId === 't_3' && event.payload.position === 1),
    )
    runner.release()
    await started.done
    await waitFor(() => ofType(rig.published, 'turn.completed').length === 2)
    expect(ofType(rig.published, 'turn.started').some((event) => event.turnId === 't_2')).toBe(false)
    const third = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_3')
    expect(third).toMatchObject({ payload: { turnId: 't_3', input: { text: '排队二' } } })
    expect(() => rig.service.dropQueuedTurn(sessionId, 't_2')).toThrowError(
      expect.objectContaining({ code: 'QUEUED_TURN_NOT_FOUND' }),
    )
  })

  it('R16 PATCH: the edited text wins at dequeue time and no dedicated frame is emitted', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '起点' })
    await rig.service.queue(sessionId, { text: '排队一' })
    expect(rig.service.updateQueuedTurn(sessionId, 't_2', '改文本')).toEqual({ turnId: 't_2', position: 1 })
    await started.done
    await waitFor(() => ofType(rig.published, 'turn.completed').length === 2)
    const queued = ofType(rig.published, 'turn.queued')
    expect(queued).toHaveLength(1)
    expect(queued[0]?.payload).toEqual({ turnId: 't_2', position: 1, text: '排队一' })
    const second = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_2')
    expect(second).toMatchObject({ payload: { input: { text: '改文本' } } })
    expect(() => rig.service.updateQueuedTurn(sessionId, 't_missing', 'x')).toThrowError(
      expect.objectContaining({ code: 'QUEUED_TURN_NOT_FOUND' }),
    )
  })
})

describe('SessionService cancel (S-01 R17, E9)', () => {
  it('cancel aborts the active tool and settles turn.cancelled, then idles', async () => {
    const runner = new FakeToolRunner(new FakeClock(T0_MS), [{ hold: true }])
    const rig = await createRig({
      runner,
      scripts: [toolScript(T0_MS + 100, 'c_1')],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '取消我' })
    await waitFor(() => runner.calls.length === 1)
    rig.service.cancelTurn(sessionId)
    const outcome = await started.done
    expect(outcome.status).toBe('cancelled')
    expect(runner.signals[0]?.aborted).toBe(true)
    expect(rig.published.at(-1)).toMatchObject({ type: 'turn.cancelled', turnId: started.turnId })
    expect(rig.service.get(sessionId).status).toBe('idle')
    expect(() => rig.service.cancelTurn(sessionId)).toThrowError(
      expect.objectContaining({ code: 'UNPROCESSABLE_SESSION_IDLE' }),
    )
  })
})
