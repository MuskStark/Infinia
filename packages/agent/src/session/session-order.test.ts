import { describe, expect, it } from 'vitest'

import { foldEvent, initialState } from './fold.js'
import { createRig, modelSession, ofType, T0_MS } from './orchestrator-rig.js'

/**
 * specs/http R46 / specs/session R26/E26 〔2026-12-15 补〕(card W-A): the
 * sidebar sort key folds from `session.updated` patches — a finite number
 * sets it, anything else is ignored (the sandbox fold discipline) — and the
 * PATCH pass-through writes it verbatim into the one appended frame.
 */

const iso = (ms: number): string => new Date(ms).toISOString()

function frameAt(seq: number, patch: Record<string, unknown>): {
  seq: number
  ts: string
  sessionId: string
  turnId: null
  type: 'session.updated'
  payload: { sessionId: string; patch: Record<string, unknown> }
} {
  return {
    seq,
    ts: iso(T0_MS),
    sessionId: 's_1',
    turnId: null,
    type: 'session.updated',
    payload: { sessionId: 's_1', patch },
  }
}

describe('order fold (specs/session R26/E26)', () => {
  it('a finite patch order sets the field; a non-finite one is ignored; absent stays absent', () => {
    const state = initialState()
    expect(state.order).toBeUndefined()
    foldEvent(state, frameAt(2, { order: 15 }))
    expect(state.order).toBe(15)
    // E26: a hand-written `patch:{order:"x"}` frame folds as if the key were
    // absent — the previous value survives.
    foldEvent(state, frameAt(3, { order: 'x' }))
    expect(state.order).toBe(15)
    foldEvent(state, frameAt(4, { order: Number.NaN }))
    expect(state.order).toBe(15)
    foldEvent(state, frameAt(5, { order: Number.POSITIVE_INFINITY }))
    expect(state.order).toBe(15)
    foldEvent(state, frameAt(6, {}))
    expect(state.order).toBe(15)
  })
})

describe('order PATCH passthrough (specs/http R46)', () => {
  it('update({order}) appends one session.updated with patch.order and folds into the session', async () => {
    const rig = await createRig()
    const sessionId = await modelSession(rig)
    expect(rig.service.get(sessionId).order).toBeUndefined()

    await rig.service.update(sessionId, { order: 15 })
    // `modelSession` already published its own model patch; exactly ONE
    // session.updated frame may carry the order key.
    const patches = ofType(rig.published, 'session.updated')
      .map((event) => event.payload.patch)
      .filter((patch) => 'order' in patch)
    expect(patches).toHaveLength(1)
    expect(patches[0]).toEqual({ order: 15 })
    expect(rig.service.get(sessionId).order).toBe(15)
  })
})
