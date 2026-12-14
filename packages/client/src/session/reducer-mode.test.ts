// Session-mode folding (specs/web/SPEC.md R10, card W2 / S-04 R25): the
// interaction mode rides `session.updated` patches; the view mirrors it so
// consumers read plan mode without refetching the resource. Split out of
// reducer.test.ts to keep both files under the 500-line rule.
import { describe, expect, it } from 'vitest'
import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq

function modeUpdated(mode: unknown): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'session.updated', payload: { sessionId: SID, patch: { mode } } }
}

/** A patch without `mode` (the reducer must leave the view alone). */
function titleUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'session.updated', payload: { sessionId: SID, patch: { title: 'x' } } }
}

describe('reduce · session mode', () => {
  it('starts in default and folds patch {mode:"plan"} into the view', () => {
    expect(initialView.mode).toBe('default')
    const view = reduce(initialView, modeUpdated('plan'))
    expect(view.mode).toBe('plan')
  })

  it('folds patch {mode:"default"} back', () => {
    const planned = reduce(initialView, modeUpdated('plan'))
    expect(reduce(planned, modeUpdated('default')).mode).toBe('default')
  })

  it('keeps the view identity for patches without (or with an unknown) mode', () => {
    const planned = reduce(initialView, modeUpdated('plan'))
    expect(reduce(planned, titleUpdated())).toBe(planned)
    expect(reduce(planned, modeUpdated('turbo'))).toBe(planned)
  })
})
