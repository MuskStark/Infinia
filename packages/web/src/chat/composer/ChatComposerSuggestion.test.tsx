/*
 * Prompt-suggestion request discipline through the real composer (specs/web
 * R161, card W-D): one POST …/suggest per turn key, silent failures, and the
 * chat.promptSuggestion switch. Split out of ChatComposer.test.tsx by the
 * 500-line gate; the ghost/keys acceptance lives there.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { useChatPrefsStore } from '../../state/chatPrefs.js'
import { jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { resetAttachmentDraftsForTests } from './attachmentDraftStore.js'
import { COMPOSER_TS, composerWorld, renderComposer, type RenderedComposer } from '../../test/composerWorld.js'
import { resetDraftsForTests, useDraftStore } from '../session/draftStore.js'
import { markSessionViewHydrated, resetSessionViews } from '../session/viewStore.js'

const textarea = (): HTMLTextAreaElement =>
  screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement

const SUGGESTION = '要不要顺手补一个回归测试？'
const PLACEHOLDER = '输入消息，输入 / 选择工具或操作，输入 @ 引用文件或会话'

const suggestPosts = (harness: RenderedComposer): number =>
  harness.requests.filter((request) => request.method === 'POST' && request.url.pathname.endsWith('/suggest')).length

const tick = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** A completed turn: user input, an assistant message, idle again. */
function completedTurn(seq: number, turnId: string, messageId: string): Event[] {
  return [
    { seq, ts: COMPOSER_TS, sessionId: 's_01', turnId, type: 'turn.started', payload: { turnId, input: { text: '第一个问题' } } },
    { seq: seq + 1, ts: COMPOSER_TS, sessionId: 's_01', turnId, type: 'message.delta', payload: { messageId, part: 'text', text: '完整回答' } },
    { seq: seq + 2, ts: COMPOSER_TS, sessionId: 's_01', turnId, type: 'message.completed', payload: { messageId, part: 'text' } },
    { seq: seq + 3, ts: COMPOSER_TS, sessionId: 's_01', turnId, type: 'turn.completed', payload: { turnId, durationMs: 900, usage: { inputTokens: 10, outputTokens: 5 } } },
  ]
}

/** The composer world plus a scripted POST …/suggest answer per call. */
function worldAnswering(answers: (string | number)[]): (request: RecordedRequest) => Response {
  const world = composerWorld()
  let call = 0
  return (request) => {
    if (request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_01/suggest') {
      const answer = answers[Math.min(call, answers.length - 1)]
      call += 1
      return typeof answer === 'number'
        ? jsonResponse(answer, { error: { code: 'UNPROCESSABLE_NO_MODEL', message: 'no resolvable model' } })
        : jsonResponse(200, { text: answer, modelId: 'deepseek-v4-flash' })
    }
    return world(request)
  }
}

function renderAfterTurn(handler: (request: RecordedRequest) => Response): RenderedComposer {
  const harness = renderComposer({ sessionId: 's_01', handler })
  act(() => {
    for (const event of completedTurn(1, 't_1', 'm_1')) harness.emit(event)
    markSessionViewHydrated('s_01')
  })
  return harness
}

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetSessionViews()
  resetDraftsForTests()
  resetAttachmentDraftsForTests()
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

afterEach(cleanup)

describe('ChatComposer suggestion requests (R161)', () => {
  it('requests once per turn key — a new turn asks exactly once more', async () => {
    const harness = renderAfterTurn(worldAnswering([SUGGESTION]))
    await waitFor(() => {
      expect(suggestPosts(harness)).toBe(1)
    })
    await tick()
    expect(suggestPosts(harness)).toBe(1)
    act(() => {
      for (const event of completedTurn(5, 't_2', 'm_2')) harness.emit(event)
    })
    await waitFor(() => {
      expect(suggestPosts(harness)).toBe(2)
    })
    harness.unmount()
  })

  it('a 422 answer is silent — no ghost, no retry, no error log', async () => {
    const errorSpy = vi.spyOn(console, 'error')
    const harness = renderAfterTurn(worldAnswering([422, SUGGESTION]))
    await tick()
    expect(document.querySelector('[data-part="composer-suggestion"]')).toBeNull()
    expect(textarea().placeholder).toBe(PLACEHOLDER)
    expect(suggestPosts(harness)).toBe(1)
    act(() => {
      for (const event of completedTurn(5, 't_2', 'm_2')) harness.emit(event)
    })
    await waitFor(() => {
      expect(document.querySelector('[data-part="composer-suggestion"]')).not.toBeNull()
    })
    const logged = errorSpy.mock.calls.filter(
      (call) => String(call[0]).includes('suggest') || String(call[0]).includes('UNPROCESSABLE'),
    )
    expect(logged).toEqual([])
    errorSpy.mockRestore()
    harness.unmount()
  })

  it('the 输入建议 switch off never requests; on again applies live (E284 ④)', async () => {
    const harness = renderComposer({ sessionId: 's_01', handler: worldAnswering([SUGGESTION]) })
    act(() => {
      useChatPrefsStore.getState().setPrefs({ promptSuggestion: false })
    })
    act(() => {
      for (const event of completedTurn(1, 't_1', 'm_1')) harness.emit(event)
      markSessionViewHydrated('s_01')
    })
    await tick()
    expect(suggestPosts(harness)).toBe(0)
    expect(document.querySelector('[data-part="composer-suggestion"]')).toBeNull()
    act(() => {
      useChatPrefsStore.getState().setPrefs({ promptSuggestion: true })
    })
    await waitFor(() => {
      expect(suggestPosts(harness)).toBe(1)
    })
    await waitFor(() => {
      expect(document.querySelector('[data-part="composer-suggestion"]')).not.toBeNull()
    })
    harness.unmount()
  })

  it('a composing Tab never accepts the ghost — the IME keeps its keys (R161)', async () => {
    const harness = renderAfterTurn(worldAnswering([SUGGESTION]))
    await waitFor(() => {
      expect(document.querySelector('[data-part="composer-suggestion"]')).not.toBeNull()
    })
    fireEvent.keyDown(textarea(), { key: 'Tab', isComposing: true })
    expect(document.querySelector('[data-part="composer-suggestion"]')).not.toBeNull()
    expect(useDraftStore.getState().drafts['s_01']).toBeUndefined()
    // The settled key still accepts.
    fireEvent.keyDown(textarea(), { key: 'Tab' })
    expect(useDraftStore.getState().drafts['s_01']).toBe(SUGGESTION)
    harness.unmount()
  })
})
