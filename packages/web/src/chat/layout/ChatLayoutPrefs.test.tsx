// Card U21 (specs/web/SPEC.md R151 ② · E268/E270) layout acceptance in jsdom:
// 对话列表位置=右侧 renders the list bar after the main column, 宽布局模式
// lifts --chat-w to the wide token, and 拖拽边缘调整对话宽度 mounts a drag
// handle whose pointer drag updates chat.narrowWidth live (persisted on
// pointerup through the client-group seam). jsdom has no layout, so the
// contract is the style attribute, the DOM order and the store updates.
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import {
  CHAT_NARROW_DEFAULT_WIDTH,
  CHAT_NARROW_MAX_WIDTH,
  CHAT_NARROW_MIN_WIDTH,
  CHAT_PREF_KEYS,
  useChatPrefsStore,
  type ChatPrefs,
} from '../../state/chatPrefs.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../../test/chatHarness.js'
import { ApiProvider } from '../session/api.js'
import { ChatLayout } from './ChatLayout.js'
import { DEFAULT_BUDGET_SETTINGS, DEFAULT_CONTEXT_SETTINGS, DEFAULT_MEMORY_SETTINGS } from '@infinia/v2-protocol'

beforeAll(async () => {
  await initI18n()
})

const BASE = {
  sessionId: 's_1',
  title: '测试会话',
  modelLabel: 'm-1',
  sandbox: 'workspace-write',
  workspaceName: null,
} as const

function renderLayout(record: RecordedRequest[] = []): HTMLElement {
  let saved: Record<string, unknown> = {}
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.url.pathname === '/api/v1/settings') {
      if (request.method === 'PATCH') {
        saved = { ...saved, ...(JSON.parse(request.bodyText ?? '{}').client as Record<string, unknown>) }
      }
      // patchClientKeys reads the document first (S-14 R4); the client SDK
      // parses the response through SettingsDocumentSchema, so serve a full
      // document for both verbs.
      return jsonResponse(200, {
        appearance: { theme: 'light', language: 'zh', fontSize: 14 },
        chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
        memory: DEFAULT_MEMORY_SETTINGS,
        projects: { lastProjectId: null },
        budget: DEFAULT_BUDGET_SETTINGS,
        context: DEFAULT_CONTEXT_SETTINGS,
        client: saved,
        system: { dataDir: '/data', version: '0.0.0-test' },
      })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  })
  const { container } = render(
    <ApiProvider api={api}>
      <ChatLayout
        {...BASE}
        sidebar={<aside data-part="session-sidebar">列表</aside>}
        messages={<p>正文</p>}
        composer={<div data-testid="composer-slot">输入区</div>}
      />
    </ApiProvider>,
  )
  return container
}

/** Re-reads the live list bar / main column (positional children remount). */
function listAndSection(container: HTMLElement): { list: Element; section: Element } {
  const list = container.querySelector('[data-part="session-sidebar"]')
  const section = container.querySelector('section')
  if (list === null || section === null) throw new Error('chat layout structure missing')
  return { list, section }
}

/** Sets one preference inside React's act (no fireEvent here). */
function setPref(patch: Partial<ChatPrefs>): void {
  act(() => {
    useChatPrefsStore.getState().setPrefs(patch)
  })
}

/** True when `before` precedes `after` in document order. */
function precedes(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
}

afterEach(() => {
  window.localStorage.removeItem('infinia.chatPrefs')
  useChatPrefsStore.getState().syncFromClient({})
})

describe('chat layout preferences (U21 · R151)', () => {
  it('对话列表位置=右侧 renders the list bar after the main column (E268)', () => {
    const container = renderLayout()
    // left (default): list bar first.
    const left = listAndSection(container)
    expect(precedes(left.list, left.section)).toBe(true)

    setPref({ chatListPosition: 'right' })
    const right = listAndSection(container)
    expect(precedes(right.section, right.list)).toBe(true)
    expect(precedes(right.list, right.section)).toBe(false)
  })

  it('宽布局模式 lifts --chat-w to the wide token on the page root (E270)', () => {
    const container = renderLayout()
    const page = container.querySelector('[data-slot="chat-page"]') as HTMLElement
    expect(page.style.getPropertyValue('--chat-w')).toBe('')

    setPref({ wideMode: true })
    expect(page.style.getPropertyValue('--chat-w')).toBe('var(--content-w-wide)')

    setPref({ wideMode: false, narrowResizable: true, narrowWidth: 960 })
    expect(page.style.getPropertyValue('--chat-w')).toBe('960px')

    setPref({ narrowResizable: false })
    expect(page.style.getPropertyValue('--chat-w')).toBe('')
  })

  it('the drag handle updates narrowWidth live and persists on pointerup (E270)', async () => {
    const record: RecordedRequest[] = []
    const container = renderLayout(record)
    // Off: no handle.
    expect(container.querySelector('[data-part="chat-resize-handle"]')).toBeNull()

    setPref({ narrowResizable: true })
    const handle = container.querySelector('[data-part="chat-resize-handle"]') as HTMLElement
    expect(handle.getAttribute('role')).toBe('separator')
    // Default start width (unset narrowWidth reads the token default).
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 900, button: 0 })
    // Dragging left widens; the store follows every move.
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 880 })
    expect(useChatPrefsStore.getState().prefs.narrowWidth).toBe(CHAT_NARROW_DEFAULT_WIDTH + 20)
    // Dragging right narrows, clamped at the minimum.
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 99999 })
    expect(useChatPrefsStore.getState().prefs.narrowWidth).toBe(CHAT_NARROW_MIN_WIDTH)
    // Far left clamps at the maximum.
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: -99999 })
    expect(useChatPrefsStore.getState().prefs.narrowWidth).toBe(CHAT_NARROW_MAX_WIDTH)
    // pointerup releases the drag and persists the width (async two-step
    // seam: patchClientKeys reads the document, then PATCHes).
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: -99999 })
    await waitFor(() => {
      const last = record.filter((r) => r.method === 'PATCH').at(-1)
      const client = JSON.parse(last?.bodyText ?? '{}').client as Record<string, unknown>
      expect(client[CHAT_PREF_KEYS.narrowResizable]).toBe(true)
      expect(client[CHAT_PREF_KEYS.narrowWidth]).toBe(CHAT_NARROW_MAX_WIDTH)
    })
  })

  it('宽布局 wins over the drag width; the handle disappears in wide mode', () => {
    const container = renderLayout()
    setPref({ narrowResizable: true, wideMode: true })
    expect(container.querySelector('[data-part="chat-resize-handle"]')).toBeNull()
    const page = container.querySelector('[data-slot="chat-page"]') as HTMLElement
    expect(page.style.getPropertyValue('--chat-w')).toBe('var(--content-w-wide)')
  })
})
