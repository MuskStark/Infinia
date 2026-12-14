/*
 * Idle re-render guard (third walkthrough, item 2): with no events arriving
 * and no interaction, the chat page must not re-render on a timer. The one
 * state that used to keep ticking forever is a turn parked on an unresolved
 * approval — user-facing idle, yet `AssistantMessage` kept its wall-clock
 * elapsed timer running, re-rendering the message ~4x per second. The test
 * mounts the session route, parks the turn on an approval, lets the load
 * settle, and counts commits through the Profiler hook over one real second.
 */
import { cleanup, act } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ProfilerOnRenderCallback } from 'react'

import { initI18n } from '../../i18n/index.js'
import type { Event } from '@infinia/v2-protocol'
import { renderChatRoute } from '../../test/chatHarness.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import { resetPreviewStoreForTests } from '../layout/previewStore.js'
import { resetWorkspacePanelStoreForTests } from '../layout/workspacePanel.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetWorkspacePanelStoreForTests()
  resetPreviewStoreForTests()
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

const SESSION = makeSession({ id: 's_01', title: '空闲重渲染测量' })
const TS = '2026-12-01T08:00:00.000Z'

/** Parks the turn on an unresolved approval: user-facing idle from here on. */
function approvalParkedEvents(): Event[] {
  return [
    { seq: 1, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'turn.started', payload: { turnId: 't_1', input: { text: '建一个示例文件' } } },
    { seq: 2, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'message.delta', payload: { messageId: 'm_1', part: 'text', text: '好的，我来创建。' } },
    {
      seq: 3, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'approval.requested',
      payload: {
        approvalId: 'a_1', callId: 'c_1', title: 'Run command', command: 'ls -la',
        reason: 'execute needs approval', options: ['allow-once', 'allow-always', 'deny'],
      },
    },
  ]
}

/** Counts route commits over `ms` of real, eventless time. */
async function idleCommits(path: string, events: Event[], ms: number): Promise<number> {
  let commits = 0
  const onRender: ProfilerOnRenderCallback = () => {
    commits += 1
  }
  // R109 (card U17): `/` boots into the empty session (detail answered), so
  // both idle targets are real session mounts — the R27 boot and its
  // navigation settle inside the warm-up window below.
  const EMPTY = makeSession({ id: 's_empty', title: '' })
  const harness = renderChatRoute(path, {
    handler: chatWorld({ sessions: [SESSION, EMPTY], detail: path === '/' ? EMPTY : SESSION }).handler,
    onRender,
  })
  await import('@testing-library/react').then(({ screen, waitFor }) =>
    waitFor(() => {
      expect(document.querySelector('[data-slot="chat-page"]')).not.toBeNull()
    }),
  )

  for (const event of events) act(() => harness.emit(event))
  // Let the events' own settle storm finish before opening the idle window.
  await new Promise((resolve) => setTimeout(resolve, 800))
  commits = 0
  await new Promise((resolve) => setTimeout(resolve, ms))
  await harness.unmount()
  return commits
}

describe('ChatPage idle re-renders', () => {
  it('commits at most twice in one idle second with the turn parked on an approval', { timeout: 30_000 }, async () => {
    const commits = await idleCommits('/sessions/s_01', approvalParkedEvents(), 1000)
    expect(commits).toBeLessThanOrEqual(2)
  })

  it('commits nothing in one idle second on the booted empty session (R109 landing)', { timeout: 30_000 }, async () => {
    const commits = await idleCommits('/', [], 1000)
    expect(commits).toBe(0)
  })
})
