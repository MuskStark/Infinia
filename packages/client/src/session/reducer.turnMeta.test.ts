// Per-turn usage and error folding (specs/web/SPEC.md R98, card U9): the
// settled frame's meta line reads `turnUsage[turnId]` and the failed frame's
// error card reads `turnErrors[turnId]` — both are per-turn view projections
// the session-cumulative `usage` / `lastError` cannot express. Split out of
// reducer.test.ts to keep that file under the 500-line rule.
import { describe, expect, it } from 'vitest'
import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq

function turnStarted(turnId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.started', payload: { turnId } }
}

function turnCompleted(turnId: string): Event {
  return {
    seq: next(),
    ts: TS,
    sessionId: SID,
    turnId,
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 10, outputTokens: 20 } },
  }
}

function turnFailed(turnId: string): Event {
  return {
    seq: next(),
    ts: TS,
    sessionId: SID,
    turnId,
    type: 'turn.failed',
    payload: { turnId, error: { code: 'TURN_FAILED', message: 'plan mode: only read-only tools are allowed' } },
  }
}

describe('reduce · turn usage and error records (R98)', () => {
  it('turn.completed records the payload usage under turnUsage[turnId]', () => {
    const view = reduce(reduce(initialView, turnStarted('t_1')), turnCompleted('t_1'))
    expect(view.turnUsage['t_1']).toEqual({ inputTokens: 10, outputTokens: 20 })
    // The cumulative session usage still accumulates alongside.
    expect(view.usage.outputTokens).toBe(20)
    expect(Object.keys(view.turnErrors)).toHaveLength(0)
  })

  it('turn.failed records the error under turnErrors[turnId] while usage stays unset', () => {
    const view = reduce(reduce(initialView, turnStarted('t_1')), turnFailed('t_1'))
    expect(view.turnErrors['t_1']).toEqual({
      code: 'TURN_FAILED',
      message: 'plan mode: only read-only tools are allowed',
    })
    expect(view.turnUsage['t_1']).toBeUndefined()
    expect(view.lastError?.code).toBe('TURN_FAILED')
  })

  it('records are per turn: two turns keep both entries', () => {
    let view = reduce(initialView, turnStarted('t_1'))
    view = reduce(view, turnCompleted('t_1'))
    view = reduce(view, turnStarted('t_2'))
    view = reduce(view, turnFailed('t_2'))
    expect(Object.keys(view.turnUsage)).toEqual(['t_1'])
    expect(Object.keys(view.turnErrors)).toEqual(['t_2'])
  })
})
