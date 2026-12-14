// 〔2026-12-13 补 · 代码审查〕 acceptance: the reconnecting banner. Unit: it
// renders only while the store says 'reconnecting'. Integration: the REAL
// transport over a fake fetch — the pump's first attempt fails (503), the
// banner appears; the retry delivers a live frame, the banner disappears.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import {
  resetConnectionStatusForTests,
  useConnectionStatusStore,
} from '../session/connectionStatusStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import { renderChatRoute } from '../../test/chatHarness.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import { ConnectionBanner } from './ConnectionBanner.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetConnectionStatusForTests()
  resetSessionViews()
})

afterEach(cleanup)

describe('ConnectionBanner (unit)', () => {
  it('renders nothing while connected', () => {
    render(<ConnectionBanner />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows the reconnecting notice while the pump is down and clears on recovery', async () => {
    render(<ConnectionBanner />)
    act(() => {
      useConnectionStatusStore.getState().set('reconnecting')
    })
    expect(screen.getByRole('status').textContent).toBe('连接已断开，正在重连…')
    expect(document.querySelector('[data-part="connection-banner"]')).toBeTruthy()
    act(() => {
      useConnectionStatusStore.getState().set('open')
    })
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })
})

describe('ConnectionBanner (real transport)', () => {
  it('appears while the pump retries a dead server and disappears on a live frame', async () => {
    const SESSION = makeSession({ id: 's_cb', title: '断线横幅' })
    const world = chatWorld({ sessions: [SESSION], detail: SESSION })
    let failures = 0
    const encoder = new TextEncoder()
    const started: Event = {
      seq: 1,
      ts: '2026-12-01T08:00:00Z',
      sessionId: SESSION.id,
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '第一条' } },
    }
    const seamFetch: typeof fetch = (input, init) => {
      const url = new URL(String(input))
      if (url.pathname === '/api/v1/events' && failures < 1) {
        failures += 1
        return Promise.resolve(
          new Response('nope', { status: 503, headers: { 'content-type': 'text/plain' } }),
        )
      }
      const controller = new AbortController()
      const signal = init?.signal ?? controller.signal
      const body = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(
            encoder.encode(`id: ${started.seq}\nevent: ${started.type}\ndata: ${JSON.stringify(started)}\n\n`),
          )
          signal.addEventListener(
            'abort',
            () => {
              try {
                streamController.error(new Error('aborted'))
              } catch {
                // Already closed.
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
    const harness = renderChatRoute(`/sessions/${SESSION.id}`, {
      handler: world.handler,
      seamFetch,
    })

    // First pump attempt answers 503: the banner says reconnecting (the
    // state flaps connecting→reconnecting while retrying — just wait for it).
    expect(await screen.findByRole('status', {}, { timeout: 4000 })).toBeTruthy()
    await waitFor(() => {
      expect(useConnectionStatusStore.getState().state).toBe('reconnecting')
    })

    // A live frame arrives: the pump is open again and the banner is gone.
    await screen.findByText('第一条', {}, { timeout: 4000 })
    await waitFor(() => {
      expect(useConnectionStatusStore.getState().state).toBe('open')
    })
    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull()
    })
    await harness.unmount()
  })
})
