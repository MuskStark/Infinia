/*
 * Connection budget (specs/web/SPEC.md R42): Chromium allows ~6 HTTP
 * connections per host, so an app tab may hold exactly ONE long-lived SSE —
 * the app-wide pump (`GET /api/v1/events`, no sessionId). The per-session
 * history replay (R24) is a transient request: the server writes the log
 * history, marks the end of the burst with the `: replay-end` comment
 * (specs/http R46) and keeps the rest of the stream live; the client folds
 * the replayed frames, aborts the request at the boundary and leaves the
 * live frames to the pump it already holds. These tests run the REAL
 * transport (`sseEventStream`) over a fake fetch that behaves like the
 * server, and count the HTTP connections.
 */
import { cleanup, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { renderChatRoute } from '../../test/chatHarness.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import { resetSessionViews } from './viewStore.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
})

afterEach(() => {
  cleanup()
  resetSessionViews()
})

const TS = '2026-12-01T08:00:00.000Z'

function turnStarted(sessionId: string, seq: number, turnId: string, text: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'turn.started',
    payload: { turnId, input: { text } },
  }
}

function messageDelta(sessionId: string, seq: number, turnId: string, text: string): Event {
  return {
    seq,
    ts: TS,
    sessionId,
    turnId,
    type: 'message.delta',
    payload: { messageId: `m_${seq}`, part: 'text', text },
  }
}

const SESSION = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })

const HISTORY: Event[] = [
  turnStarted('s_01', 1, 't_h1', '帮我看看这段日志'),
  messageDelta('s_01', 2, 't_h1', '日志显示 404。'),
]

interface SseRequest {
  url: URL
  headers: Headers
  signal: AbortSignal
}

/**
 * A fetch that answers `/api/v1/events` like the real server: a replay
 * request (`Last-Event-ID`) first writes the history frames, then the
 * `: replay-end` boundary comment, and then keeps the connection OPEN (live
 * frames would follow); a pump request (no sessionId) just stays open. The
 * client must abort the replay at the boundary — an abort errors the body,
 * exactly like killing the socket. Every request is recorded.
 */
function makeServerLikeFetch(history: Event[]): {
  fetch: typeof fetch
  requests: SseRequest[]
} {
  const requests: SseRequest[] = []
  const encoder = new TextEncoder()
  const serverLike: typeof fetch = (input, init) => {
    const url = new URL(String(input))
    const controller = new AbortController()
    const signal = init?.signal ?? controller.signal
    const headers = new Headers(init?.headers)
    requests.push({ url, headers, signal })
    const isReplay = headers.get('last-event-id') !== null
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        if (isReplay) {
          for (const event of history) {
            streamController.enqueue(
              encoder.encode(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
            )
          }
          streamController.enqueue(encoder.encode(': replay-end\n\n'))
        }
        // The stream stays open after the burst — the abort below is what
        // ends it, mirroring the server's live tail on the same connection.
        signal.addEventListener(
          'abort',
          () => {
            try {
              streamController.error(new Error('aborted'))
            } catch {
              // Already closed (boundary abort released the reader first).
            }
          },
          { once: true },
        )
      },
    })
    return Promise.resolve(
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    )
  }
  return { fetch: serverLike, requests }
}

describe('connection budget: one long-lived SSE per tab (specs/web R42)', () => {
  it('opens the pump once; the replay is a separate request aborted at the boundary', async () => {
    const { fetch, requests } = makeServerLikeFetch(HISTORY)
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, seamFetch: fetch })

    // The replay was folded: the session timeline renders its history.
    expect(await screen.findByText('帮我看看这段日志')).toBeTruthy()

    await waitFor(() => {
      expect(requests.length).toBe(2)
    })
    const pumpRequests = requests.filter((request) => request.url.searchParams.get('sessionId') === null)
    const replayRequests = requests.filter((request) => request.url.searchParams.get('sessionId') === 's_01')
    expect(pumpRequests).toHaveLength(1)
    expect(pumpRequests[0]!.url.pathname).toBe('/api/v1/events')
    expect(replayRequests).toHaveLength(1)
    expect(replayRequests[0]!.url.pathname).toBe('/api/v1/events')
    expect(replayRequests[0]!.headers.get('last-event-id')).toBe('0')

    // The replay request was aborted once the boundary comment arrived —
    // the tab is back to exactly ONE long-lived SSE (the pump).
    await waitFor(() => {
      expect(replayRequests[0]!.signal.aborted).toBe(true)
    })
    expect(pumpRequests[0]!.signal.aborted).toBe(false)

    await harness.unmount()
    // Unmount tears the pump down with the provider tree.
    expect(pumpRequests[0]!.signal.aborted).toBe(true)
  })

  it('keeps live-only sessions on the pump alone (no history, no lingering request)', async () => {
    const { fetch, requests } = makeServerLikeFetch([])
    const empty = makeSession({ id: 's_empty', title: '空会话' })
    const world = chatWorld({ sessions: [empty], detail: empty })
    const harness = renderChatRoute('/sessions/s_empty', { handler: world.handler, seamFetch: fetch })
    await screen.findByRole('heading', { name: empty.title })

    await waitFor(() => {
      expect(requests.length).toBe(2)
    })
    // The replay answered nothing and still closed at the boundary.
    const replayRequests = requests.filter((request) => request.url.searchParams.get('sessionId') !== null)
    expect(replayRequests).toHaveLength(1)
    await waitFor(() => {
      expect(replayRequests[0]!.signal.aborted).toBe(true)
    })
    const pumpRequests = requests.filter((request) => request.url.searchParams.get('sessionId') === null)
    expect(pumpRequests).toHaveLength(1)
    expect(pumpRequests[0]!.signal.aborted).toBe(false)

    await harness.unmount()
  })
})
