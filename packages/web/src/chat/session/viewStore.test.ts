// Card F2.1 data-layer units: the EventLog→SessionView fold, the id-keyed
// registry (ingestEvent), and the shared status store the list bar's
// statusOf reads. Events arrive typed from the fixtures — no schema casts,
// no network.
import { act, renderHook } from '@testing-library/react'
import { describe, expect, beforeEach, it, vi } from 'vitest'
import { initialView } from '@infinia/v2-client'

import {
  hasSessionViewStoreForTests,
  ingestEvent,
  ingestEvents,
  resetSessionView,
  resetSessionViews,
  useSessionView,
  useSessionViewStoreForTests,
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

describe('ingestEvents: a batched history replay', () => {
  it('folds every frame and notifies the store and the status store once', () => {
    const store = useSessionViewStoreForTests('s_batch')
    const listener = vi.fn()
    store.subscribe(listener)
    const statusListener = vi.fn()
    sessionStatusStore.subscribe(statusListener)
    const frames = [1, 2, 3].map((seq) => messageDeltaEvent('s_batch', seq, `第${seq}段`))

    ingestEvents(frames)

    expect(store.getView().parts[0]?.text).toBe('第1段第2段第3段')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(statusListener).toHaveBeenCalledTimes(1)
  })

  it('converges to the seq-ordered fold when a frame lands before the tail', () => {
    const store = useSessionViewStoreForTests('s_batchooo')
    const listener = vi.fn()
    store.subscribe(listener)

    ingestEvents([
      messageDeltaEvent('s_batchooo', 3, '，世界'),
      turnStartedEvent('s_batchooo', 1),
      messageDeltaEvent('s_batchooo', 2, '你好'),
    ])

    expect(store.getView().parts).toMatchObject([{ text: '你好，世界' }])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('merges a replayed batch under live frames already in the store', () => {
    const store = useSessionViewStoreForTests('s_livenow')
    act(() => {
      ingestEvent(messageDeltaEvent('s_livenow', 5, '_tail'))
    })
    const view = store.getView()

    ingestEvents([
      turnStartedEvent('s_livenow', 1),
      messageDeltaEvent('s_livenow', 2, 'head'),
      // A duplicate of the live frame is dropped.
      messageDeltaEvent('s_livenow', 5, 'tail'),
    ])

    expect(store.getView().parts).toMatchObject([{ text: 'head_tail' }])
    expect(view.parts[0]?.text).toBe('_tail')
  })

  it('drops global frames, routes each session to its own store, and ignores an empty batch', () => {
    const store = useSessionViewStoreForTests('s_mix')
    const listener = vi.fn()
    store.subscribe(listener)

    ingestEvents([])

    expect(listener).not.toHaveBeenCalled()
    ingestEvents([notificationCreatedEvent(1), messageDeltaEvent('s_mix', 1, 'a'), messageDeltaEvent('s_other', 1, 'b')])
    expect(store.getView().parts[0]?.text).toBe('a')
    expect(hasSessionViewStoreForTests('')).toBe(false)
  })
  it('drops the fold on resetSessionView and keeps the mounted reader attached', () => {
    // An edit-and-resend resets the view and replays the rewritten log. The
    // page stays mounted: it must hear the replayed frames, or the resent
    // answer never renders.
    const { result } = renderHook(() => useSessionView('s_reset'))
    act(() => {
      ingestEvent(messageDeltaEvent('s_reset', 1, 'old'))
    })
    expect(result.current.parts[0]?.text).toBe('old')

    act(() => {
      resetSessionView('s_reset')
    })
    expect(result.current).toBe(initialView)
    expect(useSessionViewStoreForTests('s_reset').listeners().size).toBe(1)

    act(() => {
      ingestEvents([turnStartedEvent('s_reset', 1), messageDeltaEvent('s_reset', 2, 'new')])
    })
    expect(result.current.parts[0]?.text).toBe('new')
    expect(result.current.status).toBe('running')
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
