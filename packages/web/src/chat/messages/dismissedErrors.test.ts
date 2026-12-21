// Card W-C (specs/web R160 · E283): the in-memory 已关闭错误 store. The
// dismissed set is keyed per session and holds turn ids only — page-life
// memory, nothing persisted, no protocol frames (R160's 决策). The store
// never leaves the web layer: a refresh clears it by construction.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { dismissTurnError, isTurnErrorDismissed, resetForTests, subscribe } from './dismissedErrors.js'

beforeEach(() => {
  resetForTests()
})

describe('dismissedErrors (specs/web R160, card W-C)', () => {
  it('dismiss marks exactly that (session, turn) pair', () => {
    expect(isTurnErrorDismissed('s_1', 't_1')).toBe(false)
    dismissTurnError('s_1', 't_1')
    expect(isTurnErrorDismissed('s_1', 't_1')).toBe(true)
  })

  it('another session and another turn stay unaffected', () => {
    dismissTurnError('s_1', 't_1')
    expect(isTurnErrorDismissed('s_2', 't_1')).toBe(false)
    expect(isTurnErrorDismissed('s_1', 't_2')).toBe(false)
  })

  it('resetForTests clears the set (test isolation = the refresh story)', () => {
    dismissTurnError('s_1', 't_1')
    resetForTests()
    expect(isTurnErrorDismissed('s_1', 't_1')).toBe(false)
  })

  it('empty ids are a no-op (the MessageList default sessionId)', () => {
    const listener = vi.fn()
    subscribe('', listener)
    dismissTurnError('', 't_1')
    dismissTurnError('s_1', '')
    expect(isTurnErrorDismissed('', 't_1')).toBe(false)
    expect(isTurnErrorDismissed('s_1', '')).toBe(false)
    expect(listener).not.toHaveBeenCalled()
  })

  it('notifies session listeners on change only; unsubscribe stops it', () => {
    const listener = vi.fn()
    const unsubscribe = subscribe('s_1', listener)
    // No notification without a change.
    expect(listener).not.toHaveBeenCalled()
    dismissTurnError('s_1', 't_1')
    expect(listener).toHaveBeenCalledTimes(1)
    // Dismissing the same turn again is not a change.
    dismissTurnError('s_1', 't_1')
    expect(listener).toHaveBeenCalledTimes(1)
    // A dismissal in another session does not leak across sessions.
    dismissTurnError('s_2', 't_9')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    dismissTurnError('s_1', 't_2')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
