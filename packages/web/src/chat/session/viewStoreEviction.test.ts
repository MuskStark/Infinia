// R147 〔2026-12-13 补 · 代码审查〕 acceptance: the session view registry
// recycles. `session.deleted` drops the store (and never mints one for an
// unknown deleted id), and the registry keeps at most 16 non-active stores
// LRU — the open session's store is never evicted, and an evicted session
// simply replays again on its next open.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import {
  hasSessionViewStoreForTests,
  ingestEvent,
  markSessionViewHydrated,
  resetSessionViews,
  sessionViewIsHydrated,
  sessionViewStoreCountForTests,
  setActiveSessionView,
  useSessionViewStoreForTests,
} from './viewStore.js'

const TS = '2026-12-01T08:00:00.000Z'

const started = (sessionId: string, seq: number): Event => ({
  seq,
  ts: TS,
  sessionId,
  turnId: `t_${seq}`,
  type: 'turn.started',
  payload: { turnId: `t_${seq}`, input: { text: 'x' } },
})

const deleted = (sessionId: string, seq: number): Event => ({
  seq,
  ts: TS,
  sessionId,
  turnId: null,
  type: 'session.deleted',
  payload: { sessionId },
})

beforeEach(() => {
  resetSessionViews()
  setActiveSessionView(null)
})

describe('view store recycling (R147)', () => {
  it('session.deleted drops the store and its hydrated mark', () => {
    ingestEvent(started('s_1', 1))
    markSessionViewHydrated('s_1')
    expect(sessionViewIsHydrated('s_1')).toBe(true)
    expect(sessionViewStoreCountForTests()).toBe(1)

    ingestEvent(deleted('s_1', 2))
    expect(sessionViewStoreCountForTests()).toBe(0)
    expect(sessionViewIsHydrated('s_1')).toBe(false)
    expect(useSessionViewStoreForTests('s_1').getView().timeline).toHaveLength(0)
  })

  it('session.deleted for an unknown session does not mint a store', () => {
    ingestEvent(deleted('s_ghost', 1))
    expect(sessionViewStoreCountForTests()).toBe(0)
  })

  it('keeps at most 16 non-active stores, LRU; the active store is never evicted', () => {
    setActiveSessionView('s_active')
    ingestEvent(started('s_active', 1))
    for (let i = 0; i < 19; i += 1) {
      ingestEvent(started(`s_${i}`, i + 2))
    }
    // 20 minted; the cap evicted the four oldest NON-ACTIVE stores
    // (s_0..s_3) — the open session's store survives even as the eldest.
    expect(sessionViewStoreCountForTests()).toBe(16)
    expect(useSessionViewStoreForTests('s_active').getView().timeline).toHaveLength(1)
    expect(hasSessionViewStoreForTests('s_0')).toBe(false)
    expect(hasSessionViewStoreForTests('s_3')).toBe(false)

    // LRU touch: reading s_4 refreshes it, so the next mint evicts s_5.
    setActiveSessionView(null)
    useSessionViewStoreForTests('s_4')
    ingestEvent(started('s_20', 30))
    expect(sessionViewStoreCountForTests()).toBe(16)
    expect(useSessionViewStoreForTests('s_4').getView().timeline).toHaveLength(1)
    expect(hasSessionViewStoreForTests('s_5')).toBe(false)
    expect(hasSessionViewStoreForTests('s_6')).toBe(true)
  })

  it('an evicted session replays again (hydration mark dropped with the store)', () => {
    ingestEvent(started('s_9', 1))
    markSessionViewHydrated('s_9')
    for (let i = 0; i < 16; i += 1) {
      ingestEvent(started(`s_x_${i}`, 100 + i))
    }
    // s_9 was the oldest non-active store and fell out of the cap.
    expect(sessionViewIsHydrated('s_9')).toBe(false)
    expect(useSessionViewStoreForTests('s_9').getView().timeline).toHaveLength(0)
  })
})
