/*
 * History hydration on session open (specs/web/SPEC.md R24, R42): the
 * app-wide stream delivers live events only — the server replays log history
 * solely on a request carrying Last-Event-ID (plan §3.3; specs/http S-15 has
 * no GET /messages). These tests mount the REAL chat page stack through the
 * chat harness with a transport that behaves like the real server: the
 * app-wide connection (no sessionId) carries only live frames, and a
 * per-session connection with Last-Event-ID 0 writes the session log history
 * and then ENDS at the replay boundary (specs/http R46 `: replay-end`) — the
 * hydration connection is transient; live frames keep flowing through the
 * app-wide pump. Opening a session with history must render its timeline;
 * opening one without history must show the empty list, not a stuck loader.
 */
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { renderChatRoute, TEST_BASE_URL, type FetchHandler } from '../../test/chatHarness.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import {
  ingestEvent,
  resetSessionViews,
  sessionViewIsHydrated,
  useSessionViewStoreForTests,
} from './viewStore.js'
import type { EventStreamConnect, EventStreamConnectOptions } from './stream.js'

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

function envelope(
  seq: number,
  sessionId: string,
  turnId: string | null,
): Pick<Event, 'seq' | 'ts' | 'sessionId' | 'turnId'> {
  return { seq, ts: TS, sessionId, turnId }
}

/** `turn.started` with the user input (the user bubble derives from it). */
function turnStartedWithInput(sessionId: string, seq: number, turnId: string, text: string): Event {
  return {
    ...envelope(seq, sessionId, turnId),
    type: 'turn.started',
    payload: { turnId, input: { text } },
  }
}

function messageDelta(
  sessionId: string,
  seq: number,
  turnId: string,
  messageId: string,
  text: string,
): Event {
  return {
    ...envelope(seq, sessionId, turnId),
    type: 'message.delta',
    payload: { messageId, part: 'text', text },
  }
}

function turnCompleted(sessionId: string, seq: number, turnId: string): Event {
  return {
    ...envelope(seq, sessionId, turnId),
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 10, outputTokens: 5 } },
  }
}

/** One recorded per-session replay request (sessionId + Last-Event-ID). */
interface ReplayRequest {
  sessionId: string | undefined
  lastEventId: string | undefined
}

interface ReplayAwarePump {
  connect: EventStreamConnect
  /** Pushes one event onto the app-wide (no sessionId) live connection. */
  emit(event: Event): void
  /** Releases the held-back history of the per-session replay. */
  releaseReplay(): void
  replayRequests: ReplayRequest[]
}

/**
 * A transport that behaves like the real server (specs/http R46): per-session
 * connections (sessionId set) write the log history after Last-Event-ID and
 * then end at the replay boundary — the app-wide connection carries only what
 * the test emits live and stays open. History is held back until
 * `releaseReplay()` so tests control interleaving.
 */
function replayAwarePump(history: Event[]): ReplayAwarePump {
  const liveQueue: Event[] = []
  let wakeLive: (() => void) | null = null
  const replayRequests: ReplayRequest[] = []
  let openGate: (() => void) | null = null
  const gate = new Promise<void>((resolve) => {
    openGate = resolve
  })

  const connect: EventStreamConnect = (options: EventStreamConnectOptions) => {
    if (options.sessionId !== undefined) {
      replayRequests.push({ sessionId: options.sessionId, lastEventId: options.lastEventId })
      const afterSeq = Number(options.lastEventId ?? '0')
      return (async function* () {
        await gate
        for (const event of history) {
          if (event.seq <= afterSeq) continue
          yield event
        }
        // The replay burst ends here (`: replay-end` on the wire): the
        // hydration connection closes and live frames ride the pump.
        options.onReplayEnd?.()
      })()
    }
    return (async function* () {
      for (;;) {
        while (liveQueue.length > 0) {
          const event = liveQueue.shift()
          if (event !== undefined) yield event
        }
        if (options.signal.aborted) return
        await new Promise<void>((resolve) => {
          wakeLive = resolve
          options.signal.addEventListener('abort', () => resolve(), { once: true })
        })
        wakeLive = null
      }
    })()
  }
  return {
    connect,
    emit: (event) => {
      liveQueue.push(event)
      wakeLive?.()
    },
    releaseReplay: () => openGate?.(),
    replayRequests,
  }
}

const SESSION = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })
const EMPTY_SESSION = makeSession({ id: 's_empty', title: '空会话' })

/** The message list element, once the page has mounted with `title`. */
async function messageList(title: string): Promise<HTMLElement> {
  await screen.findByRole('heading', { name: title })
  const list = document.querySelector('[data-part="message-list"]')
  if (list === null) throw new Error('message list not mounted')
  return list as HTMLElement
}

const HISTORY: Event[] = [
  turnStartedWithInput('s_01', 1, 't_h1', '帮我看看这段日志'),
  messageDelta('s_01', 2, 't_h1', 'm_h1', '日志显示 404。'),
  turnCompleted('s_01', 3, 't_h1'),
]

describe('history hydration on session open (specs/web R24)', () => {
  it('replays the per-session log when a session with history opens', async () => {
    const pump = replayAwarePump(HISTORY)
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: pump.connect })
    await messageList(SESSION.title)

    // The page asked the server for THIS session's history from the beginning.
    expect(pump.replayRequests).toEqual([{ sessionId: 's_01', lastEventId: '0' }])

    pump.releaseReplay()
    expect(await screen.findByText('帮我看看这段日志')).toBeTruthy()
    expect(await screen.findByText('日志显示 404。')).toBeTruthy()
    expect(document.querySelectorAll('[data-part="user-message"]')).toHaveLength(1)
    await harness.unmount()
  })

  it('tells the page once per replay slice, not once per frame', async () => {
    // Every store notification is a synchronous render of the page: a long
    // history that notified per frame froze the UI for the whole replay.
    const long: Event[] = [turnStartedWithInput('s_01', 1, 't_long', '长对话')]
    for (let seq = 2; seq <= 400; seq += 1) long.push(messageDelta('s_01', seq, 't_long', 'm_long', `第${seq}段。`))
    long.push(turnCompleted('s_01', 401, 't_long'))
    const pump = replayAwarePump(long)
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: pump.connect })
    await messageList(SESSION.title)
    let notifications = 0
    useSessionViewStoreForTests('s_01').subscribe(() => {
      notifications += 1
    })

    pump.releaseReplay()
    expect(await screen.findByText('长对话')).toBeTruthy()
    await waitFor(() => {
      expect(sessionViewIsHydrated('s_01')).toBe(true)
    })
    expect(notifications).toBeLessThanOrEqual(3)
    expect(document.body.textContent).toContain('第400段。')
    await harness.unmount()
  })

  it('merges replayed history with live events by seq (live first)', async () => {
    const pump = replayAwarePump(HISTORY)
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: pump.connect })
    await messageList(SESSION.title)

    // Live frames for a NEWER turn arrive while the replay is still pending.
    act(() => {
      pump.emit(turnStartedWithInput('s_01', 4, 't_h2', '第二条消息'))
      pump.emit(messageDelta('s_01', 5, 't_h2', 'm_h2', '正在处理。'))
    })
    pump.releaseReplay()

    expect(await screen.findByText('第二条消息')).toBeTruthy()
    // R152: live assistant text renders as per-word spans, so match the
    // paragraph's full text instead of a single direct text node.
    expect(
      screen.getByText(
        (_content, element) =>
          element !== null && element.tagName === 'P' && element.textContent === '正在处理。',
      ),
    ).toBeTruthy()
    await screen.findByText('帮我看看这段日志')
    // The timeline folds in seq order: the replayed turn renders BEFORE the
    // live turn even though its frames arrived later.
    const users = document.querySelectorAll('[data-part="user-message"]')
    expect(users).toHaveLength(2)
    expect(users[0]?.textContent).toContain('帮我看看这段日志')
    expect(users[1]?.textContent).toContain('第二条消息')
    await harness.unmount()
  })

  it('keeps the empty list (no loader) for a session without history', async () => {
    const pump = replayAwarePump([])
    const emptyWorld = chatWorld({ sessions: [EMPTY_SESSION], detail: EMPTY_SESSION })
    const harness = renderChatRoute('/sessions/s_empty', {
      handler: emptyWorld.handler,
      connect: pump.connect,
    })
    await messageList(EMPTY_SESSION.title)

    // Exactly one replay was requested; it answers nothing and the page
    // settles on the empty message list instead of a stuck loader.
    await waitFor(() => {
      expect(pump.replayRequests).toEqual([{ sessionId: 's_empty', lastEventId: '0' }])
    })
    const list = document.querySelector('[data-part="message-list"]')
    expect(list).not.toBeNull()
    expect(list?.textContent).toBe('')
    expect(document.querySelector('[data-part="user-message"]')).toBeNull()
    await harness.unmount()
  })

  it('replays again when the first replay was cut off before the boundary', async () => {
    // A long session, the user switches away while its history is still
    // streaming (or the connection drops): the store holds a fragment and
    // no boundary was reached, so the next open replays from the start.
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    // The first replay delivers one frame and then hangs, as a long history
    // does while the user is already leaving the page.
    const never = new Promise<void>(() => undefined)
    let firstRequests = 0
    const cut: EventStreamConnect = (options) => {
      if (options.sessionId === undefined) return liveOnly.connect(options)
      firstRequests += 1
      return (async function* () {
        yield HISTORY[0] as Event
        await never
      })()
    }
    const liveOnly = replayAwarePump([])
    const harnessA = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: cut })
    await screen.findByText('帮我看看这段日志')
    expect(firstRequests).toBe(1)
    await harnessA.unmount()

    const again = replayAwarePump(HISTORY)
    const harnessB = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: again.connect })
    await messageList(SESSION.title)
    await waitFor(() => {
      expect(again.replayRequests).toEqual([{ sessionId: 's_01', lastEventId: '0' }])
    })
    again.releaseReplay()
    expect(await screen.findByText('帮我看看这段日志')).toBeTruthy()
    expect(screen.getByText('日志显示 404。')).toBeTruthy()
    await harnessB.unmount()
  })

  it('a session that only ever received live frames is replayed when it opens', async () => {
    // The app was reloaded while a background session was still streaming:
    // its store was built from live frames alone, so its earlier turns are
    // missing until the log is replayed.
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    act(() => {
      ingestEvent(turnStartedWithInput('s_01', 4, 't_h2', '直播中的消息'))
    })

    const pump = replayAwarePump(HISTORY)
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: pump.connect })
    await messageList(SESSION.title)
    await waitFor(() => {
      expect(pump.replayRequests).toEqual([{ sessionId: 's_01', lastEventId: '0' }])
    })
    pump.releaseReplay()
    expect(await screen.findByText('帮我看看这段日志')).toBeTruthy()
    expect(screen.getByText('直播中的消息')).toBeTruthy()
    await harness.unmount()
  })

  it('retries a replay whose connection died before the boundary', async () => {
    // The page stays open; the first REPLAY request fails, the next one
    // succeeds. Only per-session connections count as replay attempts — the
    // app-wide pump connection opens alongside and is not a replay.
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    let replayAttempts = 0
    const pump = replayAwarePump(HISTORY)
    const failingOnce: EventStreamConnect = (options) => {
      if (options.sessionId === undefined) return pump.connect(options)
      replayAttempts += 1
      if (replayAttempts === 1) {
        return (async function* () {
          yield turnStartedWithInput('s_01', 1, 't_h1', '帮我看看这段日志')
          throw new Error('connection reset')
        })()
      }
      return pump.connect(options)
    }
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: failingOnce })
    await messageList(SESSION.title)
    await waitFor(
      () => {
        expect(replayAttempts).toBe(2)
      },
      { timeout: 3000 },
    )
    pump.releaseReplay()
    expect(await screen.findByText('日志显示 404。')).toBeTruthy()
    await harness.unmount()
  })

  it('hydrates once: a session whose replay reached the boundary is not replayed again', async () => {
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })

    // First mount: the store is empty, the page replays (here it answers
    // nothing) and one live event feeds the store directly.
    const first = replayAwarePump([])
    const harnessA = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: first.connect })
    await messageList(SESSION.title)
    act(() => {
      first.emit(turnStartedWithInput('s_01', 1, 't_1', '直播中的消息'))
    })
    await screen.findByText('直播中的消息')
    // The first replay runs to the boundary (it answers nothing): the
    // session's whole history — here just the live frame — is in the store.
    first.releaseReplay()
    await waitFor(() => {
      expect(sessionViewIsHydrated('s_01')).toBe(true)
    })
    await harnessA.unmount()

    // Second mount: nothing to replay, and the timeline is still there.
    const second = replayAwarePump(HISTORY)
    const harnessB = renderChatRoute('/sessions/s_01', { handler: world.handler, connect: second.connect })
    await messageList(SESSION.title)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(second.replayRequests).toEqual([])
    expect(screen.getByText('直播中的消息')).toBeTruthy()
    await harnessB.unmount()
  })

  it('stays on the injected transport (never fetches the seam)', async () => {
    const pump = replayAwarePump([turnStartedWithInput('s_01', 1, 't_h1', '帮我看看这段日志')])
    const handler: FetchHandler = (request) => {
      if (request.url.pathname === '/api/v1/events') {
        return new Response('the harness seam forbids fetch', { status: 500 })
      }
      return chatWorld({ sessions: [SESSION], detail: SESSION }).handler(request)
    }
    const harness = renderChatRoute('/sessions/s_01', { handler, connect: pump.connect })
    await messageList(SESSION.title)
    pump.releaseReplay()
    expect(await screen.findByText('帮我看看这段日志')).toBeTruthy()
    await harness.unmount()
  })
})

describe('replay-aware transport contract (plan §3.3)', () => {
  it('skips history at or below Last-Event-ID (resume)', async () => {
    const pump = replayAwarePump([
      turnStartedWithInput('s_01', 1, 't_h1', '第一条'),
      turnStartedWithInput('s_01', 2, 't_h2', '第二条'),
    ])
    const options: EventStreamConnectOptions = {
      baseUrl: TEST_BASE_URL,
      token: 'test-token',
      sessionId: 's_01',
      lastEventId: '1',
      signal: new AbortController().signal,
    }
    const collected: Event[] = []
    pump.releaseReplay()
    const controller = new AbortController()
    const generator = pump.connect({ ...options, signal: controller.signal })
    // The replay burst ends by itself at the boundary (R46); no abort needed.
    for await (const event of generator) {
      collected.push(event)
    }
    expect(collected.map((event) => event.seq)).toEqual([2])
  })
})
