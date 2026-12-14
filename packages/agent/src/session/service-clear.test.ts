import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { e2Frames } from './testing.js'
import { createRig, modelSession, ofType, plainScript, seed } from './orchestrator-rig.js'

/**
 * `SessionService.clear` tests (S-15 R20, card 核心补全 item 6): the log
 * truncates to the start, the session survives, the marker publishes as
 * `session.updated` with `clearedAt`, and the session can serve a new turn
 * right after. A busy session refuses with `SESSION_BUSY`.
 */

describe('SessionService.clear', () => {
  it('truncates the log, keeps the session and publishes the clearedAt marker', async () => {
    const rig = await createRig()
    await seed(rig, e2Frames('s_1'))
    await rig.service.attach('s_1')
    expect(rig.service.get('s_1').timeline).toHaveLength(2)

    const state = await rig.service.clear('s_1')

    expect(state.status).toBe('idle')
    expect(state.timeline).toEqual([])
    expect(state.parts).toEqual([])
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })

    // The log now holds exactly the created frame and the clearedAt marker.
    const frames = await rig.store.read('s_1')
    expect(frames.map((frame) => frame.type)).toEqual(['session.created', 'session.updated'])
    const marker = frames[1]
    expect(marker).toMatchObject({
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: expect.objectContaining({ clearedAt: expect.any(String) }) },
    })

    // The marker is the last published event (R20: 另发 session.updated).
    const publishedMarkers = ofType(rig.published, 'session.updated')
    const last = publishedMarkers[publishedMarkers.length - 1]
    expect(last?.payload).toMatchObject({ patch: expect.objectContaining({ clearedAt: expect.any(String) }) })
  })

  it('serves a new turn right after the clear', async () => {
    const rig = await createRig({ scripts: [plainScript(1000)] })
    // e2Frames plus a model patch so the post-clear turn can start (R3).
    const modelPatch: Event = {
      seq: 99,
      ts: '2026-12-02T08:00:03.000Z',
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { model: 'test-model' } },
    }
    await seed(rig, [...e2Frames('s_1'), modelPatch])
    await rig.service.attach('s_1')

    await rig.service.clear('s_1')
    const started = await rig.service.startTurn('s_1', { text: '新回合' })
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(rig.service.get('s_1').status).toBe('idle')
    // The new turn appends after the marker; the created frame is never duplicated.
    const frames = await rig.store.read('s_1')
    expect(frames.filter((frame) => frame.type === 'session.created')).toHaveLength(1)
  })

  it('refuses to clear a busy session with SESSION_BUSY', async () => {
    // A stream that only holds until abort keeps the turn running.
    const rig = await createRig({ scripts: [{ startAt: 1000, steps: [{ holdUntilAbort: true }] }] })
    const sessionId = await modelSession(rig)
    rig.service.startTurn(sessionId, { text: '运行中' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    await expect(rig.service.clear(sessionId)).rejects.toMatchObject({ code: 'SESSION_BUSY' })
    // The busy session's log is untouched.
    expect((await rig.store.read(sessionId)).some((frame) => frame.type === 'turn.started')).toBe(true)
  })
})
