// Card F2.1 acceptance, end to end through the real router: the session
// route renders header and session title, the home route renders the F2.2
// empty state, the list bar renders on every wide viewport (R106, card U14:
// no collapse toggle any more and stale collapsed payloads are ignored),
// a narrow viewport (stubbed matchMedia) never renders the bar, and the
// sidebar's status dot follows the fake event stream (turn.started →
// 运行中). The F2.2/F2.3 wiring tests pin the suggestion→draft hand-off,
// the approval card resolve POST, the composer blocked hint and the failure
// toast. The row-menu session actions (delete confirm + the R104 removal
// fallback, pin/archive/rename) live in ChatPageSessionActions.test.tsx.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import type { Event } from '@infinia/v2-protocol'
import { createEventPump, jsonResponse, replayPumpConnect, renderChatRoute, type FetchHandler } from '../../test/chatHarness.js'
import { chatWorld, makeSession, turnStartedEvent } from '../../test/chatWorld.js'
import { NARROW_LIST_BAR_QUERY } from '../layout/listBar.js'
import { resetPreviewStoreForTests } from '../layout/previewStore.js'
import { resetWorkspacePanelStoreForTests } from '../layout/workspacePanel.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'
import { ChatPage } from './ChatPage.js'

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

/** Installs a matchMedia stub answering `matches`; returns the restore fn. */
function installMatchMedia(matches: boolean): () => void {
  const original = window.matchMedia
  const stub = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'matchMedia', { value: stub, configurable: true, writable: true })
  return () => {
    Object.defineProperty(window, 'matchMedia', { value: original, configurable: true, writable: true })
  }
}

const SESSION = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })

function rowOf(title: string): HTMLElement {
  // R82: the list is one flat column — the rows carry the title text
  // directly (card V-H: the row is a div[role=button] with
  // data-part="session-row", not a <button>; no date-group regions anymore).
  // The title also renders in the header crumb, so scope to the list.
  const sidebar = screen.getByRole('complementary', { name: '会话列表' })
  const row = within(sidebar).getByText(title).closest('[data-part="session-row"]')
  if (row === null) throw new Error(`no session row for ${title}`)
  return row as HTMLElement
}

describe('ChatPage routes', () => {
  it('renders the header with the session title at /sessions/:id', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    renderChatRoute('/sessions/s_01', { handler: world.handler })
    expect(await screen.findByRole('heading', { name: '修复登录页暗色对比度' })).toBeTruthy()
    // F2.12 wiring: SessionControls replaces the read-only pills — the model
    // picker follows the settings default and the sandbox picker is mounted.
    await waitFor(() => {
      expect(document.querySelector('[data-slot="session-controls"]')).not.toBeNull()
    })
    const modelPicker = screen.getByRole('button', { name: '选择模型' })
    expect(modelPicker.textContent).toContain('跟随默认（deepseek-v4-flash）')
    expect(screen.getByRole('button', { name: '沙箱级别' }).textContent).toContain('工作区可写')
    // The real composer (F2.10) is mounted and editable.
    const composer = screen.getByRole('textbox', { name: '消息输入框' }) as HTMLTextAreaElement
    expect(composer.hasAttribute('disabled')).toBe(false)
  })

  it('renders the reference welcome inside the booted empty session at / (specs/web R84 as revised by R109)', async () => {
    // R109 (card U17): `/` boots into the empty session (R27 reuse), so the
    // greeting now lives in the session route — the chat-01-main.png steady
    // state — together with the live header controls.
    const EMPTY = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [SESSION, EMPTY], detail: EMPTY })
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/workspace') {
        return jsonResponse(200, { rootPath: '/tmp/infinia', name: 'infinia' })
      }
      return world.handler(request)
    }
    // R146 〔2026-12-13 补〕: the greeting waits for the replay boundary —
    // the helper answers replays with an immediate replay-end, exactly like
    // the server does for a fresh session.
    const connect = replayPumpConnect(createEventPump())
    renderChatRoute('/', { handler, connect })
    await waitFor(() => {
      expect(world.requests.some((request) => request.url.pathname === '/api/v1/sessions/s_empty')).toBe(true)
    })
    expect(await screen.findByRole('heading', { name: '新会话' })).toBeTruthy()
    // R84: the ported greeting shell with the logo tile + one invitation
    // line — no workspace note, no suggestion cards, no start button.
    expect(await screen.findByText('今天想做点什么？')).toBeTruthy()
    expect(document.querySelector('[data-part="empty-logo"]')).not.toBeNull()
    expect(screen.queryByText(/当前工作区：/)).toBeNull()
    expect(screen.queryByRole('button', { name: '修一个 bug' })).toBeNull()
    expect(screen.queryByRole('button', { name: '开始新对话' })).toBeNull()
    // The boot landed in a real session: the live controls replace the
    // static entries (R27/R109).
    expect(screen.getByRole('button', { name: '选择模型' })).toBeTruthy()
  })
})

describe('ChatPage list bar visibility', () => {
  // R106 (card U14): the collapse toggle is gone — no 收起/展开列表栏
  // button exists in the header, and a stale persisted collapsed payload
  // is ignored (the column renders regardless).
  it('renders no list-bar collapse toggle and ignores a stale collapsed payload', async () => {
    localStorage.setItem('infinia.sidebar.collapsed', 'true')
    // R109: `/` boots into the empty session (detail answered for it), so
    // the titled row stays sidebar-only and unique on the screen.
    const EMPTY = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [SESSION, EMPTY], detail: EMPTY })
    renderChatRoute('/', { handler: world.handler })
    expect(await screen.findByText('修复登录页暗色对比度')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '收起列表栏' })).toBeNull()
    expect(screen.queryByRole('button', { name: '展开列表栏' })).toBeNull()
  })

  it('does not render the list bar on a narrow viewport', async () => {
    expect(NARROW_LIST_BAR_QUERY).toBe('(max-width: 959.98px)')
    const restore = installMatchMedia(true)
    try {
      const EMPTY = makeSession({ id: 's_empty', title: '' })
      const world = chatWorld({ sessions: [SESSION, EMPTY], detail: EMPTY })
      renderChatRoute('/', { handler: world.handler })
      await screen.findByRole('heading', { name: '新会话' })
      // No list bar at all: no aside, and the only session row is gone.
      expect(screen.queryByText('修复登录页暗色对比度')).toBeNull()
      expect(document.querySelector('aside')).toBeNull()
    } finally {
      restore()
    }
  })
})

describe('ChatPage status dots from the event stream', () => {
  it('turns the dot 运行中 after a turn.started event arrives', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    // Server truth first: the protocol session is idle — an idle row shows no
    // status marker (2026-12-14 Cherry alignment, card U-A).
    expect(screen.queryByRole('img', { name: '空闲' })).toBeNull()

    act(() => {
      harness.emit(turnStartedEvent('s_01', 1))
    })
    // The frame may be delivered by the page's replay connection, which folds
    // it on its next slice: wait for the marker instead of reading at once.
    expect((await screen.findByRole('img', { name: '运行中' })).getAttribute('data-tone')).toBe('running')

    await harness.unmount()
  })
})

describe('ChatPage attachment chips above the bubble', () => {
  const TS = '2026-12-01T08:00:00.000Z'

  it('renders sent chips above the user bubble from turn.started attachments', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    act(() => {
      harness.emit({
        seq: 1,
        ts: TS,
        sessionId: 's_01',
        turnId: 't_1',
        type: 'turn.started',
        payload: {
          turnId: 't_1',
          input: { text: '带附件的消息', attachments: ['at_1', 'at_2'], mentions: ['src/a.ts'] },
        },
      })
    })

    const text = await screen.findByText('带附件的消息')
    const userMessage = text.closest('[data-part="user-message"]')
    if (userMessage === null) throw new Error('no user-message part found')
    // F2.11: the attachments slot carries one read-only chip per attachment
    // id. `mentions` display is still TODO (the view keeps only attachments).
    const chips = userMessage.querySelector('[data-part="user-attachments"]')
    if (chips === null) throw new Error('no user-attachments slot found')
    expect(chips.querySelectorAll('[data-part="sent-chip"]')).toHaveLength(2)
    // The chips sit above the bubble in DOM order (the slot's contract).
    const bubble = text.closest('div.whitespace-pre-wrap')
    expect(bubble?.previousElementSibling).toBe(chips)

    await harness.unmount()
  })
})

describe('ChatPage approval and question wiring', () => {  const TS = '2026-12-01T08:00:00.000Z'

  const approvalWorld = (): { world: ReturnType<typeof chatWorld>; handler: FetchHandler } => {
    const world = chatWorld({ sessions: [SESSION] })
    // The special routes record themselves (chatWorld only records what it
    // answers) and echo the resolved resource back.
    const handler: FetchHandler = (request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1') {
        world.requests.push(request)
        return jsonResponse(200, {
          id: 'a_1', sessionId: 's_01', turnId: 't_1', callId: 'c_1', title: 'Run command',
          reason: 'execute needs approval', options: ['allow-once', 'allow-always', 'deny'],
        })
      }
      if (request.method === 'POST' && request.url.pathname === '/api/v1/questions/q_1') {
        world.requests.push(request)
        return jsonResponse(200, {
          id: 'q_1', sessionId: 's_01', turnId: 't_1', text: '继续改还是先跑测试？',
          choices: [{ id: 'c_test', label: '先跑测试' }], cardinality: 'single', allowFreeText: false,
        })
      }
      return world.handler(request)
    }
    return { world, handler }
  }

  const emitApproval = (harness: { emit: (event: Event) => void }): void => {
    act(() => {
      harness.emit({
        seq: 1, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'approval.requested',
        payload: {
          approvalId: 'a_1', callId: 'c_1', title: 'Run command', command: 'ls -la',
          reason: 'execute needs approval', options: ['allow-once', 'allow-always', 'deny'],
        },
      })
    })
  }

  it('renders the approval card from the stream and posts the decision', async () => {
    const { world, handler } = approvalWorld()
    const harness = renderChatRoute('/sessions/s_01', { handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    emitApproval(harness)
    expect(await screen.findByText('ls -la')).toBeTruthy()
    // The pending approval replaces the composer box (2026-12-14 Cherry alignment, card U-F):
    // the card sits in the composer slot and the slot holds no text field.
    const slot = document.querySelector('[data-part="pending-request-slot"]')
    expect(slot).not.toBeNull()
    expect(document.querySelector('[data-part="chat-composer"] textarea')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '仅此一次' }))
    await waitFor(() => {
      const posts = world.requests.filter((request) => request.method === 'POST')
      expect(posts).toHaveLength(1)
      expect(posts[0]?.url.pathname).toBe('/api/v1/approvals/a_1')
      expect(JSON.parse(posts[0]?.bodyText ?? '{}')).toEqual({ decision: 'allow-once' })
    })
    // The stream (not the POST) settles the card: still unresolved here.
    expect(document.querySelector('[data-part="approval-card"]')?.getAttribute('data-resolved')).toBe('false')

    await harness.unmount()
  })

  it('shows an error toast when the decision POST fails', async () => {
    const { handler } = approvalWorld()
    const failing: FetchHandler = (request) => {
      if (request.method === 'POST' && request.url.pathname === '/api/v1/approvals/a_1') {
        return jsonResponse(500, { error: { code: 'APPROVAL_FAILED', message: 'boom' } })
      }
      return handler(request)
    }
    const harness = renderChatRoute('/sessions/s_01', { handler: failing })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    emitApproval(harness)
    fireEvent.click(await screen.findByRole('button', { name: '仅此一次' }))
    expect(await screen.findByText('审批提交失败，请重试。')).toBeTruthy()

    await harness.unmount()
  })

  it('answers a question through POST /questions/:id', async () => {
    const { world, handler } = approvalWorld()
    const harness = renderChatRoute('/sessions/s_01', { handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    act(() => {
      harness.emit({
        seq: 1, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'question.asked',
        payload: {
          id: 'q_1', sessionId: 's_01', turnId: 't_1', text: '继续改还是先跑测试？',
          choices: [{ id: 'c_test', label: '先跑测试' }], cardinality: 'single', allowFreeText: false,
        },
      })
    })
    fireEvent.click(await screen.findByRole('radio', { name: '先跑测试' }))
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }))

    await waitFor(() => {
      const posts = world.requests.filter((request) => request.method === 'POST')
      expect(posts).toHaveLength(1)
      expect(posts[0]?.url.pathname).toBe('/api/v1/questions/q_1')
      expect(JSON.parse(posts[0]?.bodyText ?? '{}')).toEqual({ choiceIds: ['c_test'] })
    })

    await harness.unmount()
  })
})

describe('ChatPage tool detail from completed output (third walkthrough item 3)', () => {
  const TS = '2026-12-01T08:00:00.000Z'

  it('expands a completed write-file row into the file-diff view instead of 暂无详情', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    act(() => {
      harness.emit({
        seq: 1, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'turn.started',
        payload: { turnId: 't_1', input: { text: '写一个文件' } },
      })
      harness.emit({
        seq: 2, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'tool.call.created',
        payload: { callId: 'c_write', tool: 'write-file', effect: 'write', target: 'docs/note.md' },
      })
      harness.emit({
        seq: 3, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'tool.call.completed',
        payload: {
          callId: 'c_write', tool: 'write-file', effect: 'write', target: 'docs/note.md',
          durationMs: 12, summary: 'wrote docs/note.md (+1 lines)',
          output: {
            path: 'docs/note.md', addedLines: 1, removedLines: 0,
            diff: '--- /dev/null\n+++ b/docs/note.md\n@@ -0,0 +1 @@\n+# hi',
          },
        },
      })
    })

    const row = await screen.findByRole('button', { name: /docs\/note\.md/ })
    fireEvent.click(row)

    // The file-diff view (not the 暂无详情 placeholder), with the + row.
    const detail = await screen.findByText(/# hi/)
    expect(detail.closest('[data-kind]')?.getAttribute('data-kind')).toBe('add')
    expect(document.querySelector('[data-part="tool-detail"]')?.getAttribute('data-kind')).toBe('file-diff')
    expect(screen.queryByText('暂无详情')).toBeNull()

    await harness.unmount()
  })

  it('expands a completed run-command row into the command output view', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    act(() => {
      harness.emit({
        seq: 1, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'turn.started',
        payload: { turnId: 't_1', input: { text: '跑个命令' } },
      })
      harness.emit({
        seq: 2, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'tool.call.created',
        payload: { callId: 'c_run', tool: 'run-command', effect: 'execute', target: "printf 'x'" },
      })
      harness.emit({
        seq: 3, ts: TS, sessionId: 's_01', turnId: 't_1', type: 'tool.call.completed',
        payload: {
          callId: 'c_run', tool: 'run-command', effect: 'execute', target: "printf 'x'",
          durationMs: 5, summary: "ran printf 'x' (exit 0)",
          output: { command: "printf 'x'", stdout: 'x\n', stderr: '', exitCode: 0, truncated: false },
        },
      })
    })

    fireEvent.click(await screen.findByRole('button', { name: /printf 'x'/ }))

    expect(await screen.findByText('x')).toBeTruthy()
    expect(document.querySelector('[data-part="tool-detail"]')?.getAttribute('data-kind')).toBe('command-output')
    expect(screen.getByText('退出码 0')).toBeTruthy()

    await harness.unmount()
  })
})
