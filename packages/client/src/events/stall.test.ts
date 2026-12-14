import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { connectWithRetry, type ConnectionState } from './reconnect.js'

// Card U16 (specs/web R108): a half-open connection delivers no bytes and
// raises no error, so the retry layer — which only reacts to errors and
// stream ends — would wait forever and the session view freezes mid-turn
// (the reported "turn hangs" incident: the client stopped at seq 1907 of the
// log while the server completed the turn). The transport's stall watchdog
// aborts a connection that stays silent for `stallTimeoutMs` — the server's
// heartbeat comments (specs/http R46) count as liveness — and
// connectWithRetry then reconnects with Last-Event-ID so the server replays
// the gap from the session log.

function deltaFrame(seq: number): string {
  return JSON.stringify({
    seq,
    ts: '2026-12-01T08:00:00.000Z',
    sessionId: 's_1',
    turnId: 't_1',
    type: 'message.delta',
    payload: { messageId: 'm_1', part: 'text', text: 'x' },
  })
}

interface Attempt {
  lastEventId: string | null
}

/**
 * A fetch whose first attempt delivers `firstChunks` and then goes silent
 * forever (half-open: no end, no error) — the incident's wire state. The
 * next attempts deliver `nextChunks` and stall the same way. Abort errors
 * the body, like killing the socket.
 */
function makeStallingFetch(firstChunks: string[], nextChunks: string[]): {
  fetch: typeof fetch
  attempts: Attempt[]
} {
  const attempts: Attempt[] = []
  let call = 0
  const encoder = new TextEncoder()
  const stalling: typeof fetch = (_input, init) => {
    const headers = new Headers(init?.headers)
    attempts.push({ lastEventId: headers.get('last-event-id') })
    const chunks = call === 0 ? firstChunks : nextChunks
    call += 1
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        init?.signal?.addEventListener(
          'abort',
          () => {
            try {
              controller.error(new Error('aborted'))
            } catch {
              // Already errored by a previous abort.
            }
          },
          { once: true },
        )
        // No close: the connection stays "open" and silent from here.
      },
    })
    return Promise.resolve(new Response(body, { status: 200 }))
  }
  return { fetch: stalling, attempts }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('stall watchdog (specs/web R108, card U16)', () => {
  it('reconnects with Last-Event-ID after a silently dead connection and replays the gap', async () => {
    vi.useFakeTimers()
    const { fetch, attempts } = makeStallingFetch(
      ['data: ' + deltaFrame(1) + '\n\n', 'data: ' + deltaFrame(2) + '\n\n'],
      ['data: ' + deltaFrame(3) + '\n\n'],
    )
    const states: ConnectionState[] = []
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        {
          baseUrl: 'http://test.local',
          token: 't',
          signal: controller.signal,
          fetchImpl: fetch,
          stallTimeoutMs: 1_000,
        },
        { onStateChange: (state) => states.push(state), delaysMs: [50] },
      )) {
        events.push(event)
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    expect(events.map((event) => event.seq)).toEqual([1, 2])
    expect(attempts).toHaveLength(1)

    // The connection went silent: no frames, no heartbeats, no error. The
    // watchdog aborts it after the stall budget and the retry layer
    // reconnects with the last seen seq — the server replays from there.
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(50)
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3])
    expect(attempts).toHaveLength(2)
    expect(attempts[1]!.lastEventId).toBe('2')

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    await done
    expect(states).toContain('reconnecting')
  })

  it('keeps the connection open while heartbeat comments arrive, and stalls when they stop', async () => {
    vi.useFakeTimers()
    const { fetch, attempts } = makeStallingFetch(
      [
        'data: ' + deltaFrame(1) + '\n\n',
        // The server's liveness signal (specs/http R46): heartbeats keep the
        // watchdog fed even when no frame flows (a long model turn).
        ': heartbeat\n\n',
      ],
      [': heartbeat\n\n', ': heartbeat\n\n', 'data: ' + deltaFrame(2) + '\n\n'],
    )
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        {
          baseUrl: 'http://test.local',
          token: 't',
          signal: controller.signal,
          fetchImpl: fetch,
          stallTimeoutMs: 1_000,
        },
        { delaysMs: [50] },
      )) {
        events.push(event)
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    expect(events.map((event) => event.seq)).toEqual([1])

    // Heartbeats count as liveness: nearly the whole budget after the last
    // comment passes without a reconnect.
    await vi.advanceTimersByTimeAsync(900)
    expect(attempts).toHaveLength(1)

    // The heartbeats stop (the connection died): the watchdog fires.
    await vi.advanceTimersByTimeAsync(200)
    await vi.advanceTimersByTimeAsync(50)
    expect(attempts).toHaveLength(2)
    expect(attempts[1]!.lastEventId).toBe('1')
    expect(events.map((event) => event.seq)).toEqual([1, 2])

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    await done
  })

  it('stallTimeoutMs: 0 disables the watchdog (a silent connection is kept)', async () => {
    vi.useFakeTimers()
    const { fetch, attempts } = makeStallingFetch(['data: ' + deltaFrame(1) + '\n\n'], [])
    const events: Event[] = []
    const controller = new AbortController()

    const done = (async () => {
      for await (const event of connectWithRetry(
        {
          baseUrl: 'http://test.local',
          token: 't',
          signal: controller.signal,
          fetchImpl: fetch,
          stallTimeoutMs: 0,
        },
        { delaysMs: [50] },
      )) {
        events.push(event)
      }
    })()

    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(attempts).toHaveLength(1)
    expect(events.map((event) => event.seq)).toEqual([1])

    controller.abort()
    await vi.advanceTimersByTimeAsync(0)
    await done
  })
})
