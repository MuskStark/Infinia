// Card W-E acceptance, sidebar integration half (specs/web R164/E287 search +
// R162/E285 hover preview) — split from SessionSidebar.test.tsx to keep every
// file under the 500-line rule. The search filters TITLES client-side (no
// requests) across all project groups; the preview card opens from the row's
// TITLE only after the Cherry delays (500/100, side right) and closes on
// Escape, the row's right-click, the list's scroll, and the row's unmount,
// while keyboard focus never opens it. Radix's portals need the same jsdom
// shims the sidebar tests use.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, Session } from '@infinia/v2-protocol'
import { initI18n } from '../i18n/index.js'
import { ApiProvider } from '../chat/session/api.js'
import {
  ingestEvent,
  markSessionViewHydrated,
  resetSessionViews,
} from '../chat/session/viewStore.js'
import { createFakeApi, jsonResponse } from '../test/chatHarness.js'
import { SessionSidebar, type SessionRuntimeStatus } from './SessionSidebar.js'
import {
  resetCollapsedProjectsForTests,
} from './projectCollapse.js'
import { resetSessionPreviewCacheForTests } from './sessionPreview.js'
import { resetSidebarWidthStoreForTests } from './width.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, ResizeObserver.name, { value: ResizeObserverStub, configurable: true })
  }
  if (typeof HTMLElement.prototype.hasPointerCapture !== 'function') {
    HTMLElement.prototype.hasPointerCapture = (): boolean => false
  }
  if (typeof HTMLElement.prototype.releasePointerCapture !== 'function') {
    HTMLElement.prototype.releasePointerCapture = (): void => {}
  }
  if (typeof HTMLElement.prototype.scrollIntoView !== 'function') {
    HTMLElement.prototype.scrollIntoView = (): void => {}
  }
  await initI18n()
})

afterEach(cleanup)

beforeEach(() => {
  localStorage.clear()
  resetSidebarWidthStoreForTests()
  resetCollapsedProjectsForTests()
  sessionSequence = 0
  projectSequence = 0
})

let sessionSequence = 0

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

function makeSession(overrides: Partial<Session>): Session {
  sessionSequence += 1
  return {
    id: `s_test_${String(sessionSequence).padStart(3, '0')}`,
    title: `会话 ${sessionSequence}`,
    model: 'deepseek-v4-flash',
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: minutesAgo(30),
    updatedAt: minutesAgo(30),
    projectId: null,
    ...overrides,
  }
}

let projectSequence = 0

function makeProject(overrides: Partial<Project>): Project {
  projectSequence += 1
  return {
    id: `p_test_${String(projectSequence).padStart(3, '0')}`,
    name: `项目 ${projectSequence}`,
    directory: `/tmp/proj-${projectSequence}`,
    createdAt: '2026-12-09T08:00:00Z',
    updatedAt: '2026-12-09T08:00:00Z',
    ...overrides,
  }
}

interface SidebarHarness {
  view: RenderResult
}

function renderSidebar(
  sessions: Session[],
  overrides: Partial<Parameters<typeof SessionSidebar>[0]> = {},
  projects: Project[] = [],
  hostRootPath: string | null = null,
): SidebarHarness {
  const props = {
    sessions,
    projects,
    hostRootPath,
    statusOf: (): SessionRuntimeStatus => 'idle',
    activeSessionId: null,
    onSelect: vi.fn(),
    onPin: vi.fn(),
    onUnpin: vi.fn(),
    onArchive: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onNewSessionInProject: vi.fn(),
    onNewProject: vi.fn(),
    onCopyProjectPath: vi.fn(),
    onRenameProject: vi.fn(),
    onDeleteProject: vi.fn(),
    ...overrides,
  }
  const view = render(<SessionSidebar {...props} />)
  return { view }
}

const PROJECT_A = (): Project => makeProject({ id: 'p_a', name: '项目 A', directory: '/tmp/proj-a' })
const PROJECT_B = (): Project => makeProject({ id: 'p_b', name: '项目 B', directory: '/tmp/proj-b' })

// ─── Card W-E (specs/web R164 / E287): the sidebar search ───
//
// Pure client-side TITLE filtering (no requests): applied to every project
// group after the normal grouping — a group with no matches disappears whole
// (header + 新对话 row), a matched group keeps its header and its 新对话 row,
// a collapsed group with matches stays visible but collapsed, zero matches
// renders the centred 没有匹配的会话 empty state while the field keeps its
// text, and clearing restores the full list byte-identically.

function searchInput(): HTMLInputElement {
  const input = document.querySelector('[data-part="session-search"]')
  if (input === null) throw new Error('no session-search field rendered')
  return input as HTMLInputElement
}

function typeQuery(query: string): void {
  fireEvent.change(searchInput(), { target: { value: query } })
}

function visibleSessionIds(): (string | null)[] {
  return Array.from(document.querySelectorAll('[data-session-id]')).map((node) =>
    node.getAttribute('data-session-id'),
  )
}

describe('sidebar search (card W-E · R164/E287)', () => {
  it('typing filters every project group to matching titles, keeping matched group headers and their 新对话 row', () => {
    const a = PROJECT_A()
    const b = PROJECT_B()
    const aDeploy = makeSession({ title: '部署脚本', projectId: 'p_a', updatedAt: minutesAgo(10) })
    const aOther = makeSession({ title: '周报整理', projectId: 'p_a', updatedAt: minutesAgo(20) })
    const bDeploy = makeSession({ title: '部署回滚', projectId: 'p_b', updatedAt: minutesAgo(30) })
    renderSidebar([aDeploy, aOther, bDeploy], {}, [a, b])
    expect(visibleSessionIds()).toHaveLength(3)

    typeQuery('部署')
    expect(visibleSessionIds()).toEqual([aDeploy.id, bDeploy.id])
    // Matched groups keep their headers…
    expect(screen.getByText('项目 A')).toBeTruthy()
    expect(screen.getByText('项目 B')).toBeTruthy()
    // …and a matched group keeps its 新对话 row (it belongs to the project,
    // not the filter — the W-E decision W-F may revisit).
    expect(screen.getAllByTestId('project-new-session')).toHaveLength(2)
    // The unmatched row is gone with its group intact for the other match.
    expect(screen.queryByText('周报整理')).toBeNull()
  })

  it('a group with no matches disappears whole (header and 新对话 row with it)', () => {
    const a = PROJECT_A()
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' }), makeSession({ title: '周报整理', projectId: 'p_b' })], {}, [a, PROJECT_B()])
    typeQuery('部署')
    expect(screen.queryByText('项目 B')).toBeNull()
    // Only project A's 新对话 row remains.
    expect(screen.getAllByTestId('project-new-session')).toHaveLength(1)
  })

  it('zero matches renders the centred 没有匹配的会话 empty state; the field keeps its value', () => {
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [PROJECT_A()])
    const input = searchInput()
    input.focus()
    typeQuery('不存在的标题')
    const empty = screen.getByText('没有匹配的会话')
    // The existing column empty-state classes (py-10 / centred / 12px / --text-3).
    expect(empty.className).toContain('py-10')
    expect(empty.className).toContain('text-center')
    expect(empty.className).toContain('items-center')
    expect(empty.className).toContain('justify-center')
    expect(empty.className).toContain('text-[length:var(--fs-12)]')
    expect(empty.className).toContain('text-[color:var(--text-3)]')
    expect(screen.queryByText('项目 A')).toBeNull()
    // The field itself keeps focus and text.
    expect(searchInput().value).toBe('不存在的标题')
    expect(document.activeElement?.getAttribute('data-part')).toBe('session-search')
  })

  it('clearing restores the byte-identical full grouped list', () => {
    const a = PROJECT_A()
    const b = PROJECT_B()
    const aDeploy = makeSession({ title: '部署脚本', projectId: 'p_a', pinned: true, updatedAt: minutesAgo(10) })
    const aOther = makeSession({ title: '周报整理', projectId: 'p_a', updatedAt: minutesAgo(20) })
    const bDeploy = makeSession({ title: '部署回滚', projectId: 'p_b', updatedAt: minutesAgo(30) })
    renderSidebar([aDeploy, aOther, bDeploy], {}, [a, b])
    const before = visibleSessionIds()
    typeQuery('部署')
    expect(visibleSessionIds()).not.toEqual(before)
    typeQuery('')
    expect(visibleSessionIds()).toEqual(before)
    expect(screen.getByText('项目 A')).toBeTruthy()
    expect(screen.getByText('项目 B')).toBeTruthy()
  })

  it('the search is title-only: a model id that matches does not keep a row (R164 decision)', () => {
    renderSidebar([makeSession({ title: '周报整理', model: 'deepseek-v4-flash', projectId: 'p_a' })], {}, [PROJECT_A()])
    typeQuery('deepseek')
    expect(screen.getByText('没有匹配的会话')).toBeTruthy()
  })

  it('a collapsed group with matches stays visible but collapsed (no auto-expand)', () => {
    const a = PROJECT_A()
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [a])
    fireEvent.click(screen.getByRole('button', { name: /项目 A/ }))
    expect(screen.queryByText('部署脚本')).toBeNull()
    typeQuery('部署')
    // The group survives with its header, still collapsed.
    expect(screen.getByText('项目 A')).toBeTruthy()
    expect(screen.queryByText('部署脚本')).toBeNull()
    expect(screen.queryByText('没有匹配的会话')).toBeNull()
  })

  it('the search field sits between the header row and the scroll region (it does not scroll away)', () => {
    const { view } = renderSidebar([], {}, [PROJECT_A()])
    const aside = view.container.querySelector('aside') as HTMLElement
    const children = Array.from(aside.children)
    // [0] header row, [1] search field, [2] scroll region, [3] resize handle.
    expect(children[0]?.querySelector('[data-part="sidebar-add-project"]')).not.toBeNull()
    expect(children[1]?.querySelector('[data-part="session-search"]')).not.toBeNull()
    expect(children[2]?.querySelector('[data-part="project-group"]')).not.toBeNull()
  })
})

// ─── Card W-E (specs/web R162 / E285): the session-row hover preview ───
//
// Hovering the row's TITLE (only) opens the card after the Cherry delays
// (500 / 100, side right); the hydrated view supplies the two real snippets,
// a never-opened session lazy-fetches `GET …/preview` exactly once per page
// life; Escape, the row's right-click and the row's unmount (filter) close
// the card; keyboard focus never opens it; a second hover moves the card.

const SIDEBAR_SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
}

function hydrateSession(sessionId: string, userText: string, assistantText: string): void {
  act(() => {
    ingestEvent({
      seq: 1,
      ts: '2026-12-16T08:00:00Z',
      sessionId,
      turnId: 't1',
      type: 'turn.started',
      payload: { turnId: 't1', input: { text: userText } },
    })
    ingestEvent({
      seq: 2,
      ts: '2026-12-16T08:00:05Z',
      sessionId,
      turnId: 't1',
      type: 'message.delta',
      payload: { messageId: 'm1', part: 'text', text: assistantText },
    })
    ingestEvent({
      seq: 3,
      ts: '2026-12-16T08:00:06Z',
      sessionId,
      turnId: 't1',
      type: 'message.completed',
      payload: { messageId: 'm1', part: 'text' },
    })
    markSessionViewHydrated(sessionId)
  })
}

function previewCard(): Element | null {
  return document.querySelector('[data-part="session-preview-card"]')
}

/**
 * The row's title span — located through the preview trigger so an OPEN
 * card's title row (which repeats the text in its portal) never collides.
 */
function rowTitle(title: string): HTMLElement {
  return screen.getByText(title, { selector: '[data-part="session-preview-trigger"]' }) as HTMLElement
}

async function openPreviewOn(title: string): Promise<void> {
  fireEvent.pointerEnter(rowTitle(title))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
}

describe('session-row hover preview (card W-E · R162/E285)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    resetSessionPreviewCacheForTests()
    resetSessionViews()
  })

  it('hovering the TITLE (not the row) opens the card after 500ms with title/project/model/time and the hydrated snippets', async () => {
    const a = PROJECT_A()
    const opened = makeSession({ title: '部署脚本', projectId: 'p_a' })
    hydrateSession(opened.id, '帮我写一个脚本\n注意换行', '第一段回复\n最后一段')
    renderSidebar([opened], {}, [a])
    // Hovering the ROW first opens nothing.
    fireEvent.pointerEnter(screen.getByText('部署脚本').closest('[data-part="session-row"]') as HTMLElement)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(previewCard()).toBeNull()
    // Hovering the TITLE does — but only after the full 500ms delay.
    fireEvent.pointerEnter(rowTitle('部署脚本'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(previewCard()).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    const card = previewCard()
    expect(card).not.toBeNull()
    expect(card?.querySelector('[data-part="session-preview-title"]')?.textContent).toBe('部署脚本')
    expect(card?.querySelector('[data-part="session-preview-project"]')?.textContent).toBe('项目 A')
    // The override renders the raw model id (no display-name resolution here).
    expect(card?.querySelector('[data-part="session-preview-model"]')?.textContent).toBe('deepseek-v4-flash')
    expect(card?.querySelector('[data-part="session-preview-updated"]')?.textContent).toMatch(/^更新时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(card?.querySelector('[data-part="session-preview-first-user"]')?.textContent).toBe('帮我写一个脚本 注意换行')
    expect(card?.querySelector('[data-part="session-preview-last-assistant"]')?.textContent).toBe('第一段回复 最后一段')
  })

  it('Escape closes the open card and a late open cannot bring it back', async () => {
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [PROJECT_A()])
    await openPreviewOn('部署脚本')
    expect(previewCard()).not.toBeNull()
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(previewCard()).toBeNull()
    // The card must not re-appear when Radix's timers run on.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(previewCard()).toBeNull()
  })

  it('keyboard focus never opens the card (hover-only)', async () => {
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [PROJECT_A()])
    const row = screen.getByText('部署脚本').closest('[data-part="session-row"]') as HTMLElement
    fireEvent.focus(row)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000)
    })
    expect(previewCard()).toBeNull()
  })

  it('a right click on the row closes the open card at once', async () => {
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [PROJECT_A()])
    await openPreviewOn('部署脚本')
    expect(previewCard()).not.toBeNull()
    const row = rowTitle('部署脚本').closest('[data-part="session-row"]') as HTMLElement
    act(() => {
      fireEvent.contextMenu(row)
    })
    expect(previewCard()).toBeNull()
  })

  it('scrolling the sidebar list closes the open card', async () => {
    const { view } = renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' })], {}, [PROJECT_A()])
    await openPreviewOn('部署脚本')
    expect(previewCard()).not.toBeNull()
    const scroller = view.container.querySelector('aside .overflow-y-auto') as HTMLElement
    act(() => {
      fireEvent.scroll(scroller)
    })
    expect(previewCard()).toBeNull()
  })

  it('hovering a second row moves the single card', async () => {
    const a = PROJECT_A()
    const first = makeSession({ title: '部署脚本', projectId: 'p_a', updatedAt: minutesAgo(10) })
    const second = makeSession({ title: '部署回滚', projectId: 'p_a', updatedAt: minutesAgo(20) })
    renderSidebar([first, second], {}, [a])
    await openPreviewOn('部署脚本')
    expect(previewCard()?.querySelector('[data-part="session-preview-title"]')?.textContent).toBe('部署脚本')
    // Move to the second row's title: the first card closes, the second opens
    // after its own 500ms hover delay (no two cards at once).
    fireEvent.pointerLeave(rowTitle('部署脚本'))
    fireEvent.pointerEnter(rowTitle('部署回滚'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(previewCard()).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(previewCard()?.querySelector('[data-part="session-preview-title"]')?.textContent).toBe('部署回滚')
  })

  it('a row filtered out while its card is open closes the card (row unmount)', async () => {
    renderSidebar([makeSession({ title: '部署脚本', projectId: 'p_a' }), makeSession({ title: '周报整理', projectId: 'p_a' })], {}, [PROJECT_A()])
    await openPreviewOn('部署脚本')
    expect(previewCard()).not.toBeNull()
    typeQuery('周报')
    expect(screen.queryByText('部署脚本')).toBeNull()
    expect(previewCard()).toBeNull()
  })

  it('a non-hydrated session lazy-fetches the preview exactly once per page life', async () => {
    const fake = createFakeApi((request) => {
      if (request.url.pathname === '/api/v1/settings') return jsonResponse(200, SIDEBAR_SETTINGS)
      if (request.url.pathname === '/api/v1/sessions/s_never/preview') {
        return jsonResponse(200, { firstUserText: '懒加载的提问', lastAssistantText: '懒加载的回答' })
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    })
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ApiProvider api={fake.api}>
          <SessionSidebar
            sessions={[makeSession({ title: '从未打开', projectId: 'p_a', id: 's_never' })]}
            projects={[PROJECT_A()]}
            hostRootPath={null}
            statusOf={(): SessionRuntimeStatus => 'idle'}
            activeSessionId={null}
            onSelect={vi.fn()}
            onPin={vi.fn()}
            onUnpin={vi.fn()}
            onArchive={vi.fn()}
            onRename={vi.fn()}
            onDelete={vi.fn()}
            onNewSessionInProject={vi.fn()}
            onNewProject={vi.fn()}
            onCopyProjectPath={vi.fn()}
            onRenameProject={vi.fn()}
            onDeleteProject={vi.fn()}
          />
        </ApiProvider>
      </QueryClientProvider>,
    )
    await openPreviewOn('从未打开')
    // The lazy fetch rides microtasks, not timers — one flush lands it. No
    // findBy* here: its polling interval is a real-timer victim under the
    // fake clock.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(screen.getByText('懒加载的提问')).not.toBeNull()
    expect(screen.getByText('懒加载的回答')).not.toBeNull()
    const previewRequests = fake.requests.filter((request) => request.url.pathname.endsWith('/preview'))
    expect(previewRequests).toHaveLength(1)
    // Hover away and back: the page-memory cache answers, no second fetch.
    fireEvent.pointerLeave(rowTitle('从未打开'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })
    await openPreviewOn('从未打开')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(screen.getByText('懒加载的提问')).not.toBeNull()
    expect(fake.requests.filter((request) => request.url.pathname.endsWith('/preview'))).toHaveLength(1)
  })
})
