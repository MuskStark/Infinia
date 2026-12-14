// Card F2.1 data-layer units: the EventLog→SessionView fold, the id-keyed
// registry (ingestEvent), and the shared status store the list bar's
// statusOf reads. Events arrive typed from the fixtures — no schema casts,
// no network.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, beforeEach, it } from 'vitest'

import {
  ingestEvent,
  resetSessionViews,
  useSessionView,
} from './viewStore.js'
import {
  createSessionStatusStore,
  sessionStatusStore,
  useSessionStatusLookup,
} from './statusStore.js'
import {
  messageDeltaEvent,
  notificationCreatedEvent,
  turnCompletedEvent,
  turnStartedEvent,
} from '../../test/chatWorld.js'

beforeEach(() => {
  resetSessionViews()
})

describe('useSessionView', () => {
  it('starts at the untouched initial view, including for null (new session)', () => {
    const { result } = renderHook(() => useSessionView(null))
    expect(result.current.status).toBe('idle')
    expect(result.current.parts).toEqual([])
    expect(result.current.turnId).toBeNull()
  })

  it('folds stream events: turn.started flips the status, message.delta appends text', () => {
    const { result } = renderHook(() => useSessionView('s_01'))
    act(() => {
      ingestEvent(turnStartedEvent('s_01', 1))
    })
    expect(result.current.status).toBe('running')
    expect(result.current.turnId).toBe('t_fix_1')

    act(() => {
      ingestEvent(messageDeltaEvent('s_01', 2, '你好'))
      ingestEvent(messageDeltaEvent('s_01', 3, '，世界'))
    })
    // Parts also carry `startedAt` from the envelope since the view-model completion.
    expect(result.current.parts).toMatchObject([
      { messageId: 'm_fix_1', part: 'text', text: '你好，世界', done: false },
    ])
    expect(result.current.parts[0]?.startedAt).toEqual(expect.any(String))

    act(() => {
      ingestEvent(turnCompletedEvent('s_01', 4))
    })
    expect(result.current.status).toBe('idle')
    expect(result.current.usage.outputTokens).toBe(5)
  })

  it('keeps events of different sessions in separate stores', () => {
    const first = renderHook(() => useSessionView('s_01'))
    const second = renderHook(() => useSessionView('s_02'))
    act(() => {
      ingestEvent(turnStartedEvent('s_01', 1))
    })
    expect(first.result.current.status).toBe('running')
    expect(second.result.current.status).toBe('idle')
  })

  it('drops global events (empty sessionId) instead of opening a "" store', () => {
    act(() => {
      ingestEvent(notificationCreatedEvent(1))
    })
    expect(sessionStatusStore.has('')).toBe(false)
    // The next real event is unaffected (seq numbering is per source).
    const { result } = renderHook(() => useSessionView('s_10'))
    act(() => {
      ingestEvent(turnStartedEvent('s_10', 2))
    })
    expect(result.current.status).toBe('running')
  })

  it('converges to the seq-ordered fold when events arrive out of order', () => {
    // History hydration (specs/web R24) merges replayed log frames with the
    // live pump: later-seq frames can arrive first. The fold must equal the
    // seq-ordered one — here the seq-2 delta's text lands after the seq-1
    // delta's, regardless of arrival order.
    const { result } = renderHook(() => useSessionView('s_oOO'))
    act(() => {
      ingestEvent(messageDeltaEvent('s_oOO', 3, '，世界'))
      ingestEvent(turnStartedEvent('s_oOO', 1))
      ingestEvent(messageDeltaEvent('s_oOO', 2, '你好'))
    })
    expect(result.current.parts).toMatchObject([
      { messageId: 'm_fix_1', part: 'text', text: '你好，世界' },
    ])
    expect(result.current.status).toBe('running')
    expect(result.current.turnId).toBe('t_fix_1')
  })
})

describe('ingestEvent and the shared status store', () => {
  it('mirrors the folded status into the shared store', () => {
    expect(sessionStatusStore.get('s_09')).toBe('idle')
    act(() => {
      ingestEvent(turnStartedEvent('s_09', 1))
    })
    expect(sessionStatusStore.get('s_09')).toBe('running')
    act(() => {
      ingestEvent(turnCompletedEvent('s_09', 2))
    })
    expect(sessionStatusStore.get('s_09')).toBe('idle')
  })

  it('useSessionStatusLookup re-renders on changes and returns stable lookups', () => {
    const { result } = renderHook(() => useSessionStatusLookup())
    const lookup = result.current
    act(() => {
      sessionStatusStore.set('s_77', 'awaiting-approval')
    })
    expect(result.current).toBe(lookup) // stable identity across renders
    expect(result.current('s_77')).toBe('awaiting-approval')
    expect(result.current('s_unknown')).toBe('idle')
  })
})

describe('createSessionStatusStore', () => {
  it('notifies subscribers only on actual changes and resets cleanly', () => {
    const store = createSessionStatusStore()
    let notifications = 0
    store.subscribe(() => {
      notifications += 1
    })
    store.set('s_1', 'running')
    store.set('s_1', 'running') // unchanged — no notification
    expect(notifications).toBe(1)
    expect(store.version()).toBe(1)
    store.reset()
    expect(store.has('s_1')).toBe(false)
    expect(notifications).toBe(2)
  })
})
