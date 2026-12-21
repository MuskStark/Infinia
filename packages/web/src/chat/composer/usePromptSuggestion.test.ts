/*
 * Prompt-suggestion hook acceptance (specs/web R161, card W-D): one request
 * per turn-key, silent failures with the key still attempted, the strict
 * eligibility table (idle + assistant tail + empty draft + setting on +
 * hydrated + a real session), dismissal (Tab/Escape/edit) binding to the
 * current key, and the in-flight request aborting on key change, unmount and
 * the 10-second cap. The client API is injected, so no network here.
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialView, type SessionView, type SessionStatus, type TimelineEntry } from '@infinia/v2-client'

import { PROMPT_SUGGESTION_TIMEOUT_MS, usePromptSuggestion } from './usePromptSuggestion.js'

const messageTail = (messageId: string): TimelineEntry => ({ kind: 'message', messageId, partIds: [] })
const userTail = (turnId: string): TimelineEntry => ({ kind: 'user-message', turnId, text: '问一下', attachments: [] })
const boundaryTail = (): TimelineEntry => ({ kind: 'context-boundary', at: '2026-12-16T08:00:00.000Z' })
const activityTail = (): TimelineEntry => ({ kind: 'activity', callId: 'c_1' })

function viewOf(over: { status?: SessionStatus; turnId?: string | null; timeline?: TimelineEntry[] } = {}): SessionView {
  return {
    ...initialView,
    status: over.status ?? 'idle',
    turnId: over.turnId ?? null,
    timeline: over.timeline ?? [userTail('t_done'), messageTail('m_1')],
  }
}

interface Params {
  sessionId: string | null
  draft: string
  view: SessionView
  hydrated: boolean
  enabled: boolean
  fetchSuggestion: (sessionId: string, signal: AbortSignal) => Promise<string>
}

const SUGGESTION = '下一步要不要加回归测试？'

function baseParams(over: Partial<Params> = {}): Params {
  return {
    sessionId: 's_01',
    draft: '',
    view: viewOf(),
    hydrated: true,
    enabled: true,
    fetchSuggestion: vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION)),
    ...over,
  }
}

/** An in-flight fetcher: records the signal, settles only when told to, and
 * rejects on abort exactly like a real fetch. */
function hangingFetch(): {
  fetch: Params['fetchSuggestion']
  signals: AbortSignal[]
  settle(index: number, text: string): void
} {
  const signals: AbortSignal[] = []
  const resolvers: ((text: string) => void)[] = []
  const rejecters: ((error: unknown) => void)[] = []
  return {
    signals,
    fetch: (_sessionId, signal) => {
      signals.push(signal)
      signal.addEventListener('abort', () => {
        rejecters[signals.indexOf(signal)]?.(new Error('aborted'))
      })
      return new Promise<string>((resolve, reject) => {
        resolvers.push(resolve)
        rejecters.push(reject)
      })
    },
    settle: (index, text) => resolvers[index]!(text),
  }
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function renderSuggestion(params: Params = baseParams()) {
  return renderHook((props: Params) => usePromptSuggestion(props), { initialProps: params })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('usePromptSuggestion (R161)', () => {
  it('an eligible idle view requests once and shows the text', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result } = renderSuggestion(baseParams({ fetchSuggestion }))
    expect(result.current.text).toBe('')
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    expect(fetchSuggestion).toHaveBeenCalledTimes(1)
  })

  it('the same key never re-requests — new view identity or an off/on toggle', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion }))
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    rerender(baseParams({ fetchSuggestion, view: viewOf() }))
    await flush()
    rerender(baseParams({ fetchSuggestion, enabled: false }))
    await flush()
    expect(result.current.text).toBe('')
    rerender(baseParams({ fetchSuggestion }))
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    expect(fetchSuggestion).toHaveBeenCalledTimes(1)
  })

  it('the setting off makes zero calls and no ghost; back on applies live', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion, enabled: false }))
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(0)
    expect(result.current.text).toBe('')
    rerender(baseParams({ fetchSuggestion }))
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(1)
    expect(result.current.text).toBe(SUGGESTION)
  })

  it('a new last-entry key requests exactly one more and hides the stale text at once', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion }))
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    rerender(
      baseParams({
        fetchSuggestion,
        view: viewOf({ timeline: [userTail('t_done'), messageTail('m_1'), messageTail('m_2')] }),
      }),
    )
    expect(result.current.text).toBe('')
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(2)
    expect(result.current.text).toBe(SUGGESTION)
  })

  it('a failure is silent, never retried, and the key stays attempted', async () => {
    const failing = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.reject(new Error('422')))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion: failing }))
    await flush()
    expect(result.current.text).toBe('')
    expect(failing).toHaveBeenCalledTimes(1)
    rerender(baseParams({ fetchSuggestion: failing }))
    await flush()
    expect(failing).toHaveBeenCalledTimes(1)
    // A NEW turn (new key) does ask again.
    rerender(
      baseParams({
        fetchSuggestion: failing,
        view: viewOf({ timeline: [userTail('t_done'), messageTail('m_2')] }),
      }),
    )
    await flush()
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('an empty answer is no suggestion but still consumes the key', async () => {
    const empty = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(''))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion: empty }))
    await flush()
    expect(result.current.text).toBe('')
    rerender(baseParams({ fetchSuggestion: empty }))
    await flush()
    expect(empty).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a running view', baseParams({ view: viewOf({ status: 'running', turnId: 't_live' }) })],
    ['an awaiting-approval view', baseParams({ view: viewOf({ status: 'awaiting-approval', turnId: 't_live' }) })],
    ['an idle view mid-turn (turnId set)', baseParams({ view: viewOf({ turnId: 't_live' }) })],
    ['a user-message tail', baseParams({ view: viewOf({ timeline: [userTail('t_done')] }) })],
    ['a context-boundary tail', baseParams({ view: viewOf({ timeline: [userTail('t_done'), boundaryTail()] }) })],
    ['an activity tail', baseParams({ view: viewOf({ timeline: [userTail('t_done'), activityTail()] }) })],
    ['an empty timeline', baseParams({ view: viewOf({ timeline: [] }) })],
    ['a non-empty draft', baseParams({ draft: '我自己来写' })],
    ['the new-session page', baseParams({ sessionId: null })],
    ['an unhydrated session', baseParams({ hydrated: false })],
  ])('%s produces no ghost and no request', async (_name, params) => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result } = renderSuggestion({ ...params, fetchSuggestion })
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(0)
    expect(result.current.text).toBe('')
  })

  it('dismiss hides without re-requesting; the next turn asks again', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion }))
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    act(() => {
      result.current.dismiss()
    })
    expect(result.current.text).toBe('')
    await flush()
    rerender(baseParams({ fetchSuggestion }))
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(1)
    rerender(
      baseParams({
        fetchSuggestion,
        view: viewOf({ timeline: [userTail('t_done'), messageTail('m_2')] }),
      }),
    )
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(2)
    expect(result.current.text).toBe(SUGGESTION)
  })

  it('a draft edit dismisses the current key — clearing the draft does not resurrect it', async () => {
    const fetchSuggestion = vi.fn((_sessionId: string, _signal: AbortSignal) => Promise.resolve(SUGGESTION))
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion }))
    await flush()
    expect(result.current.text).toBe(SUGGESTION)
    rerender(baseParams({ fetchSuggestion, draft: 'x' }))
    expect(result.current.text).toBe('')
    rerender(baseParams({ fetchSuggestion }))
    expect(result.current.text).toBe('')
    await flush()
    expect(fetchSuggestion).toHaveBeenCalledTimes(1)
  })

  it('an in-flight request aborts on a key change and its result is discarded', async () => {
    const slow = hangingFetch()
    const { result, rerender } = renderSuggestion(baseParams({ fetchSuggestion: slow.fetch }))
    await flush()
    expect(slow.signals).toHaveLength(1)
    rerender(
      baseParams({
        fetchSuggestion: slow.fetch,
        view: viewOf({ timeline: [userTail('t_done'), messageTail('m_1'), messageTail('m_2')] }),
      }),
    )
    expect(slow.signals[0]!.aborted).toBe(true)
    await flush()
    expect(result.current.text).toBe('')
    // The stale answer lands after the discard — it must not show.
    slow.settle(0, '旧回合的建议')
    await flush()
    expect(result.current.text).toBe('')
    // The new key answers with its own text.
    slow.settle(1, '迟到的建议')
    await flush()
    expect(result.current.text).toBe('迟到的建议')
    expect(slow.signals).toHaveLength(2)
    expect(slow.signals[1]!.aborted).toBe(false)
  })

  it('unmount aborts the in-flight request', async () => {
    const slow = hangingFetch()
    const { unmount } = renderSuggestion(baseParams({ fetchSuggestion: slow.fetch }))
    await flush()
    expect(slow.signals).toHaveLength(1)
    unmount()
    expect(slow.signals[0]!.aborted).toBe(true)
  })

  it('the request aborts at the 10-second cap', async () => {
    vi.useFakeTimers()
    const slow = hangingFetch()
    const { result } = renderSuggestion(baseParams({ fetchSuggestion: slow.fetch }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(slow.signals).toHaveLength(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROMPT_SUGGESTION_TIMEOUT_MS - 1)
    })
    expect(slow.signals[0]!.aborted).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(slow.signals[0]!.aborted).toBe(true)
    expect(result.current.text).toBe('')
  })
})
