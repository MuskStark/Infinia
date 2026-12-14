// R146 〔2026-12-13 补 · 代码审查〕 acceptance: an UNTITLED session with
// history must show its messages once the replay lands — the old emptiness
// check (title === '' && view empty) greeted over real history until the
// replay delivered it. While the replay is pending, neither greeting nor
// transcript renders (no greeting flash over history, no transcript timers).
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-client'

import { initI18n } from '../../i18n/index.js'
import { createEventPump, jsonResponse, renderChatRoute } from '../../test/chatHarness.js'
import type { EventStreamConnect } from '../session/stream.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

const UNTITLED = makeSession({ id: 's_unt', title: '' })

const TS = '2026-12-01T08:00:00.000Z'

const started = (seq: number, turnId: string, text: string): Event => ({
  seq,
  ts: TS,
  sessionId: UNTITLED.id,
  turnId,
  type: 'turn.started',
  payload: { turnId, input: { text } },
})

const completed = (seq: number, turnId: string): Event => ({
  seq,
  ts: TS,
  sessionId: UNTITLED.id,
  turnId,
  type: 'turn.completed',
  payload: { turnId, usage: { inputTokens: 3, outputTokens: 2 } },
})

describe('untitled session with history (R146)', () => {
  it('shows the replayed messages instead of the greeting once the replay lands', async () => {
    const HISTORY: Event[] = [
      started(1, 't_1', '第一条历史'),
      completed(2, 't_1'),
      started(3, 't_2', '第二条历史'),
      completed(4, 't_2'),
    ]
    const pump = createEventPump()
    const connect: EventStreamConnect = (options) => {
      if (options.sessionId !== undefined && options.stopAfterReplay === true) {
        return (async function* () {
          for (const event of HISTORY) yield event
          options.onReplayEnd?.()
        })()
      }
      return pump.connect(options)
    }
    const world = chatWorld({ sessions: [UNTITLED], detail: UNTITLED })
    const harness = renderChatRoute(`/sessions/${UNTITLED.id}`, {
      handler: (request) => world.handler(request),
      connect,
    })

    // The greeting never appears over real history; both replayed turns do.
    await screen.findByText('第二条历史', {}, { timeout: 3000 })
    expect(screen.queryByText('今天想做点什么？')).toBeNull()
    expect(screen.getByText('第一条历史')).toBeTruthy()

    await harness.unmount()
  })

  it('renders neither greeting nor transcript while the replay is pending', async () => {
    // A replay that never ends: the session stays unhydrated.
    const pump = createEventPump()
    const connect: EventStreamConnect = (options) => {
      if (options.sessionId !== undefined && options.stopAfterReplay === true) {
        return (async function* () {
          await new Promise(() => {})
        })()
      }
      return pump.connect(options)
    }
    const world = chatWorld({ sessions: [UNTITLED], detail: UNTITLED })
    const harness = renderChatRoute(`/sessions/${UNTITLED.id}`, {
      handler: (request) => world.handler(request),
      connect,
    })
    await screen.findByRole('heading', { name: '新会话' }, { timeout: 3000 })
    // Neither the greeting nor any transcript frame: the area is blank until
    // the hydration verdict lands.
    expect(screen.queryByText('今天想做点什么？')).toBeNull()
    const region = document.querySelector('[data-slot="messages"]')
    expect(region?.textContent ?? '').toBe('')
    await harness.unmount()
  })

  it('greets inside a genuinely empty untitled session after the replay boundary', async () => {
    const pump = createEventPump()
    const connect: EventStreamConnect = (options) => {
      if (options.sessionId !== undefined && options.stopAfterReplay === true) {
        return (async function* () {
          options.onReplayEnd?.()
        })()
      }
      return pump.connect(options)
    }
    const world = chatWorld({ sessions: [UNTITLED], detail: UNTITLED })
    renderChatRoute(`/sessions/${UNTITLED.id}`, { handler: (request) => world.handler(request), connect })
    // The boundary lands with no history: the reference welcome shows.
    expect(await screen.findByText('今天想做点什么？', {}, { timeout: 3000 })).toBeTruthy()
  })
})

void jsonResponse
