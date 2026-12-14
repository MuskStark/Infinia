import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'

import { fold, foldEvent } from './fold.js'
import { MemoryLineStore } from './memory-store.js'
import { SessionLogService } from './service.js'
import { e2Frames, frameInput, tsAt } from './testing.js'

/**
 * A steer delivery (S-01 R13) inside an open turn: `turn.queued` then the
 * item's `turn.started`, followed by the ACTIVE turn's terminal frame. The
 * steer id never gets a terminal frame by design, so it must not count as an
 * open turn (S-04 R10〔2026-12-13 补〕).
 */
function steeredFrames(): Event[] {
  const base = e2Frames()
  const steerQueued: Event = {
    seq: 8,
    ts: tsAt(2.1),
    sessionId: 's_1',
    turnId: 't_2',
    type: 'turn.queued',
    payload: { turnId: 't_2', position: 1, text: '顺便看下 package.json' },
  }
  return [
    ...base.slice(0, 5),
    steerQueued,
    {
      seq: 9,
      ts: tsAt(2.2),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'turn.started',
      payload: { turnId: 't_2', input: { text: '顺便看下 package.json' } },
    },
    ...base.slice(5),
  ].map((frame, index) => ({ ...frame, seq: index + 1 }) as Event)
}

describe('fold of a steer delivery (S-01 R13, S-04 R8/R10, code review 2026-12-13)', () => {
  it('the steer turn.started keeps the active turn id and opens no turn', () => {
    const frames = steeredFrames()
    const before = fold(frames.slice(0, 7))
    expect(before.openTurnIds).toEqual(['t_1'])
    const afterSteer = foldEvent(before, frames[7] as Event)
    expect(afterSteer.openTurnIds).toEqual(['t_1'])
    expect(afterSteer.status).toBe('running')
    expect(afterSteer.turnId).toBe('t_1')
    // The user bubble and the queue removal still happen.
    expect(afterSteer.timeline.at(-1)).toEqual({ kind: 'user', turnId: 't_2', text: '顺便看下 package.json', ts: tsAt(2.2) })
    expect(afterSteer.queue).toEqual([])
    expect(afterSteer.turnStartedAt['t_2']).toBe(tsAt(2.2))
  })

  it('the active turn terminal frame leaves no open turn behind', () => {
    const state = fold(steeredFrames())
    expect(state.openTurnIds).toEqual([])
    expect(state.status).toBe('idle')
    expect(state.turnId).toBeNull()
    expect(state.turnDurations['t_1']).toBe(1400)
  })

  it('R10: load writes no closure frame for a session whose only steer is delivered', async () => {
    const store = new MemoryLineStore()
    const logs = new SessionLogService({ store, clock: new FakeClock() })
    for (const frame of steeredFrames()) await store.append('s_1', frameInput(frame))
    const before = store.rawLog('s_1')
    const state = await logs.load('s_1')
    expect(store.rawLog('s_1')).toBe(before)
    expect(state.openTurnIds).toEqual([])
    expect(state.status).toBe('idle')
    expect(state.turnId).toBeNull()
  })

  it('R10: a turn dangling across a steer is still closed once, by its own id', async () => {
    const store = new MemoryLineStore()
    const logs = new SessionLogService({ store, clock: new FakeClock() })
    for (const frame of steeredFrames().slice(0, 8)) await store.append('s_1', frameInput(frame))
    const state = await logs.load('s_1')
    const closure = store.rawLog('s_1').trim().split('\n').slice(8)
    expect(closure).toHaveLength(1)
    expect(JSON.parse(closure[0] as string)).toMatchObject({ type: 'turn.cancelled', turnId: 't_1' })
    expect(state.openTurnIds).toEqual([])
    expect(state.status).toBe('idle')
  })
})
