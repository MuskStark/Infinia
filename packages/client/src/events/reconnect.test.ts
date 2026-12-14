import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { connectWithRetry, type ConnectionState } from './reconnect.js'

// Card F0.4 tests for the retry layer, on fake timers: first stream ends after
// two events → reconnect after the first delay with Last-Event-ID carried →
// second stream continues; abort stops reconnecting for good. Custom delay
// schedules and abort-during-stream are covered too.

function deltaFrame(seq: number): string {
  return JSON.stringify({
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId: 's_1',
    turnId: null,
    type: 'message.delta',
    payload: { messageId: 'm_1', part: 'text', text: 'x' },
  })
}

interface Attempt {
  ok: boolean
  chunks: string[]
}

function makeAttemptFetch(attempts: Attempt[]): {
  fetch: typeof fetch
  lastEventIds: Array<string | null>
} {
  const lastEventIds: Array<string | null> = []
  let attempt = 0
  const fake: typeof fetch = async (_input, init) => {
    const headers = new Headers(init?.headers)
    lastEventIds.push(headers.get('last-event-id'))
    const spec = attempts[Math.min(attempt, attempts.length - 1)]!
    attempt += 1
    if (!spec.ok) return new Response('boom', { status: 503 })
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of spec.chunks) controller.enqueue(encoder.encode(chunk))
          controller.close()
        },
      }),
      { status: 200 },
    )
  }
  return { fetch: fake, lastEventIds }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('connectWithRetry', () => {
  it('reconnects with the last seq after the stream ends, and stops on abort', async () => {
    vi.useFakeTimers()
    const { fetch, lastEventIds } = makeAttemptFetch([
      { ok: true, chunks: ['data: ' + deltaFrame(1) + '\n\n', 'data: ' + deltaFrame(2) + '\n\n'] },
      { ok: true, chunks: ['data: ' + deltaFrame(3) + '\n\n'] },
    ])
    const states: ConnectionState[] = []
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        { baseUrl: 'http://test.local', token: 't', signal: controller.signal, fetchImpl: fetch },
        { onStateChange: (state) => states.push(state) },
      )) {
        events.push(event)
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    expect(events.map((event) => event.seq)).toEqual([1, 2])

    await vi.advanceTimersByTimeAsync(500)
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3])
    expect(lastEventIds[1]).toBe('2')

    // Attempt 2 ended; the retry sleep is pending. Abort now: no third request.
    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    await done
    expect(states).toEqual([
      'connecting',
      'open',
      'reconnecting',
      'connecting',
      'open',
      'reconnecting',
      'closed',
    ])
    expect(lastEventIds).toHaveLength(2)
  })

  it('walks the delaysMs schedule: productive attempts reset, bare failures step', async () => {
    vi.useFakeTimers()
    const { fetch, lastEventIds } = makeAttemptFetch([
      { ok: true, chunks: ['data: ' + deltaFrame(1) + '\n\n'] },
      { ok: false, chunks: [] },
      { ok: true, chunks: ['data: ' + deltaFrame(2) + '\n\n'] },
    ])
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        { baseUrl: 'http://test.local', token: 't', signal: controller.signal, fetchImpl: fetch },
        { delaysMs: [10, 20] },
      )) {
        events.push(event)
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    expect(events.map((event) => event.seq)).toEqual([1])

    // Productive attempt 1 reset the schedule: first retry waits delaysMs[0].
    await vi.advanceTimersByTimeAsync(9)
    expect(lastEventIds).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(lastEventIds).toHaveLength(2)

    // Bare failure (HTTP 503) steps the schedule: next retry waits delaysMs[1].
    await vi.advanceTimersByTimeAsync(19)
    expect(lastEventIds).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(lastEventIds).toHaveLength(3)
    expect(events.map((event) => event.seq)).toEqual([1, 2])

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    await done
    expect(lastEventIds).toHaveLength(3)
  })

  it('does not reconnect when the signal aborts mid-stream', async () => {
    vi.useFakeTimers()
    const encoder = new TextEncoder()
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined
    const aborting: typeof fetch = async (_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
          controller.enqueue(encoder.encode('data: ' + deltaFrame(1) + '\n\n'))
        },
      })
      init?.signal?.addEventListener('abort', () => streamController?.error(new Error('aborted')), {
        once: true,
      })
      return new Response(body, { status: 200 })
    }
    const states: ConnectionState[] = []
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        { baseUrl: 'http://test.local', token: 't', signal: controller.signal, fetchImpl: aborting },
        { onStateChange: (state) => states.push(state) },
      )) {
        events.push(event)
        controller.abort()
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(10_000)
    await done
    expect(events.map((event) => event.seq)).toEqual([1])
    expect(states).toEqual(['connecting', 'open', 'closed'])
  })
})
