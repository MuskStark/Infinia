// Card W-F (specs/web R165 · E288): the sidebar's row matrix virtualises only
// above the 120-row threshold — below it the DOM is today's exact legacy
// structure (no virtualizer marker, every row mounted); above it the mounted
// window is the viewport + 2×overscan (+ slack), rows swap on scroll, the
// mounted rows keep the full R82/R158/R154 anatomy (part hooks, aria-current,
// pin), group headers and the 新对话 row ride the matrix as measured rows,
// the search field and the empty states stay OUTSIDE the virtual window, the
// search filter composes BEFORE the matrix (a filtered count under the
// threshold drops the virtualizer again), and a row whose window unmounts
// closes its hover-preview card (W-E's behaviour, long-list regression).
// jsdom has no layout: offsetHeight is pinned at the 32px estimate on the
// prototype and the scroller's rect is special-cased there (W-B's recipe).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, Session } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { SessionSidebar, type SessionRuntimeStatus, type SessionSidebarProps } from './SessionSidebar.js'
import { SIDEBAR_VIRTUALISE_THRESHOLD_ROWS } from './useSidebarVirtualRows.js'
import { resetCollapsedProjectsForTests } from './projectCollapse.js'
import { resetSessionPreviewCacheForTests } from './sessionPreview.js'
import { resetSidebarWidthStoreForTests } from './width.js'

beforeAll(async () => {
  await initI18n()
})

const ROW_HEIGHT = 32
const CLIENT_HEIGHT = 480
const OVERSCAN = 6

beforeEach(() => {
  // TanStack's dynamic measurement reads the border box; jsdom reports 0 —
  // the stub pins every row at the estimate, so the geometry is deterministic.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => ROW_HEIGHT,
  })
  // TanStack's observeElementRect reads the SCROLLER's clientHeight
  // (getRect) — without it the viewport is 0 tall and the window stays empty.
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: function (this: HTMLElement) {
      return this.matches('aside div.overflow-y-auto') ? CLIENT_HEIGHT : ROW_HEIGHT
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: function (this: HTMLElement): DOMRect {
      const height = this.matches('aside div.overflow-y-auto') ? CLIENT_HEIGHT : ROW_HEIGHT
      const top = 0
      return { top, bottom: top + height, height, width: 260, left: 0, right: 260, x: 0, y: top } as unknown as DOMRect
    },
  })
  localStorage.clear()
  resetSidebarWidthStoreForTests()
  resetCollapsedProjectsForTests()
  sessionSequence = 0
  projectSequence = 0
})

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
  Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect')
  cleanup()
  resetSessionPreviewCacheForTests()
})

let sessionSequence = 0

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

function makeSession(overrides: Partial<Session>): Session {
  sessionSequence += 1
  return {
    id: `s_virt_${String(sessionSequence).padStart(3, '0')}`,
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
    id: `p_virt_${String(projectSequence).padStart(3, '0')}`,
    name: `项目 ${projectSequence}`,
    directory: `/tmp/proj-${projectSequence}`,
    createdAt: '2026-12-09T08:00:00Z',
    updatedAt: '2026-12-09T08:00:00Z',
    ...overrides,
  }
}

interface VirtHarness {
  view: RenderResult
  props: SessionSidebarProps
  rerender: (sessions: Session[]) => void
}

function renderSidebar(sessions: Session[], projects: Project[]): VirtHarness {
  const props: SessionSidebarProps = {
    sessions,
    projects,
    hostRootPath: null,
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
  }
  const view = render(<SessionSidebar {...props} />)
  return {
    view,
    props,
    rerender: (next: Session[]): void => {
      view.rerender(<SessionSidebar {...props} sessions={next} />)
    },
  }
}

function virtualBlock(): Element | null {
  return document.querySelector('[data-part="sidebar-virtual-rows"]')
}

function mountedWrappers(): Element[] {
  return Array.from(document.querySelectorAll('[data-index]'))
}

function sessionRowTitles(): string[] {
  return Array.from(document.querySelectorAll('[data-part="session-row"]')).map(
    (row) => row.querySelector('[data-part="session-preview-trigger"]')?.textContent ?? '',
  )
}

/** The scroller's instance stub AFTER mount; `setScrollTop` + a scroll event drive the window. */
function scrollerOf(view: RenderResult): { element: HTMLElement; setScrollTop(value: number): void } {
  const element = view.container.querySelector('aside div.overflow-y-auto') as HTMLElement
  let scrollTop = 0
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value
    },
  })
  return {
    element,
    setScrollTop: (value: number) => {
      scrollTop = value
    },
  }
}

function scrollWindow(view: RenderResult, value: number): void {
  const scroller = scrollerOf(view)
  act(() => {
    scroller.setScrollTop(value)
    scroller.element.dispatchEvent(new Event('scroll'))
  })
}

/**
 * One expanded project + `count` sessions; the highest ordinal is the newest,
 * so the three-tier order renders it first (title `<project> 会话 <n>`).
 */
function groupFixture(project: Project, count: number, firstIndex = 0): Session[] {
  const sessions: Session[] = []
  for (let i = 0; i < count; i += 1) {
    sessions.push(
      makeSession({
        title: `${project.name} 会话 ${firstIndex + i}`,
        projectId: project.id,
        updatedAt: minutesAgo(400 - (firstIndex + i)),
      }),
    )
  }
  return sessions
}

// The matrix's row arithmetic: an expanded group renders its ProjectRow as
// TWO rows (header + 新对话) plus its sessions; a collapsed group one row.
const ROWS_FOR = (sessionCount: number): number => sessionCount + 2

describe('short list — the R165 threshold keeps the pre-change DOM (E288 second half)', () => {
  it('100 rows render the exact legacy DOM: no virtualizer marker, no data-index, every row mounted', () => {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const sessions = groupFixture(a, 100)
    const { view } = renderSidebar(sessions, [a])
    expect(virtualBlock()).toBeNull()
    expect(mountedWrappers()).toHaveLength(0)
    expect(document.querySelectorAll('[data-part="session-row"]')).toHaveLength(100)
    // The legacy nesting: the group keeps its header and its 新对话 row.
    expect(document.querySelectorAll('[data-part="project-group"]')).toHaveLength(1)
    expect(screen.getAllByTestId('project-new-session')).toHaveLength(1)
    // The search field is not part of any virtual block.
    expect(document.querySelector('[data-part="session-search"]')).not.toBeNull()
    void view
  })

  it('the threshold constant is the spec value (R165: 侧栏 120 行)', () => {
    expect(SIDEBAR_VIRTUALISE_THRESHOLD_ROWS).toBe(120)
  })

  it('exactly 120 rows stay legacy; 121 rows cross the threshold', () => {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const at = groupFixture(a, 118)
    expect(ROWS_FOR(at.length)).toBe(120)
    renderSidebar(at, [a])
    expect(virtualBlock()).toBeNull()
    expect(document.querySelectorAll('[data-part="session-row"]')).toHaveLength(118)
    cleanup()
    const over = groupFixture(a, 119)
    expect(ROWS_FOR(over.length)).toBe(121)
    renderSidebar(over, [a])
    expect(virtualBlock()).not.toBeNull()
    expect(mountedWrappers().length).toBeGreaterThan(0)
    expect(mountedWrappers().length).toBeLessThan(119)
  })
})

describe('long list — the mounted window (E288 first half)', () => {
  /** Two expanded 100-session groups: 204 rows over 202 matrix entries. */
  function twoGroups(): { a: Project; b: Project; sessions: Session[] } {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const b = makeProject({ id: 'p_b', name: '项目 B' })
    const sessions = [...groupFixture(a, 100), ...groupFixture(b, 100, 100)]
    return { a, b, sessions }
  }

  it('mounts only the window: ≤ visible + 2×overscan + slack, ordered from the head', () => {
    const { a, b, sessions } = twoGroups()
    const { view } = renderSidebar(sessions, [a, b])
    expect(virtualBlock()).not.toBeNull()
    const visible = Math.ceil(CLIENT_HEIGHT / ROW_HEIGHT)
    const mounted = mountedWrappers()
    expect(mounted.length).toBeGreaterThan(0)
    expect(mounted.length).toBeLessThanOrEqual(visible + 2 * OVERSCAN + 3)
    const indexes = mounted.map((wrapper) => Number(wrapper.getAttribute('data-index')))
    expect(new Set(indexes).size).toBe(indexes.length)
    expect(indexes[0]).toBe(0)
    // The head of the list is mounted; the far end is not.
    expect(screen.getByText('项目 A 会话 99')).toBeTruthy()
    expect(screen.queryByText('项目 B 会话 199')).toBeNull()
    void view
  })

  it('every mounted wrapper carries exactly one row: a session row or a group header with its 新对话 row', () => {
    const { a, b, sessions } = twoGroups()
    renderSidebar(sessions, [a, b])
    for (const wrapper of mountedWrappers()) {
      const content = wrapper.querySelector(
        '[data-part="session-row"], [data-part="project-row"], [data-part="project-new-session"]',
      )
      expect(content).not.toBeNull()
    }
    // The group header IS a matrix row: its 新对话 row renders inside the window.
    expect(screen.getAllByTestId('project-new-session').length).toBeGreaterThan(0)
  })

  it('scrolling swaps the window: far rows unmount, deep rows mount (E288)', () => {
    const { a, b, sessions } = twoGroups()
    const { view } = renderSidebar(sessions, [a, b])
    expect(screen.queryByText('项目 A 会话 0')).toBeNull()
    scrollWindow(view, 100 * ROW_HEIGHT)
    // Entry 100 ('项目 A 会话 0') and entry 102 ('项目 B 会话 199') are in the
    // window now; entry 1 ('项目 A 会话 99') unmounted.
    expect(screen.getByText('项目 A 会话 0')).toBeTruthy()
    expect(screen.getByText('项目 B 会话 199')).toBeTruthy()
    expect(screen.queryByText('项目 A 会话 99')).toBeNull()
    void view
  })

  it('the group B header mounts when its window is in view', () => {
    const { a, b, sessions } = twoGroups()
    const { view } = renderSidebar(sessions, [a, b])
    expect(screen.queryByText('项目 B')).toBeNull()
    // Entry 101 = group B's header entry.
    scrollWindow(view, 101 * ROW_HEIGHT)
    expect(screen.getByText('项目 B')).toBeTruthy()
    void view
  })

  it('mounted rows keep the full anatomy: part hooks, aria-current, the pin, the three-tier order', () => {
    const { a, b, sessions } = twoGroups()
    // The active row must be one the first window mounts (entry 1: the
    // group's newest session).
    const active = sessions[99]
    if (active === undefined) throw new Error('fixture empty')
    const harness = renderSidebar(sessions, [a, b])
    harness.view.rerender(
      <SessionSidebar {...harness.props} sessions={sessions} activeSessionId={active.id} />,
    )
    const row = screen.getByText('项目 A 会话 99').closest('[data-part="session-row"]') as HTMLElement
    expect(row).not.toBeNull()
    expect(row.getAttribute('aria-current')).toBe('page')
    expect(row.className).toContain('h-8')
    expect(row.querySelector('[data-part="session-pin"]')).not.toBeNull()
    expect(row.querySelector('[data-part="session-avatar"]')).not.toBeNull()
    // Three-tier order above the threshold: recency within the group.
    expect(sessionRowTitles()[0]).toBe('项目 A 会话 99')
  })
})

describe('the search field and the empty states stay outside the virtual window (R164/R165)', () => {
  it('the search filter composes BEFORE the matrix: filtering below the threshold drops the virtualizer', () => {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const b = makeProject({ id: 'p_b', name: '项目 B' })
    const sessions = [
      ...groupFixture(a, 100),
      ...groupFixture(b, 100, 100),
      makeSession({ title: '部署脚本排查', projectId: 'p_a', updatedAt: minutesAgo(0) }),
    ]
    const { view } = renderSidebar(sessions, [a, b])
    expect(virtualBlock()).not.toBeNull()
    const input = document.querySelector('[data-part="session-search"]') as HTMLInputElement
    // The search field itself is never inside the virtual block.
    expect(virtualBlock()?.contains(input)).not.toBe(true)
    fireEvent.change(input, { target: { value: '部署' } })
    expect(virtualBlock()).toBeNull()
    expect(document.querySelectorAll('[data-part="session-row"]')).toHaveLength(1)
    expect(screen.getByText('部署脚本排查')).toBeTruthy()
    // Zero matches: the empty state renders instead of any matrix.
    fireEvent.change(input, { target: { value: '不存在的标题' } })
    expect(screen.getByText('没有匹配的会话')).toBeTruthy()
    expect(virtualBlock()).toBeNull()
    void view
  })
})

describe('W-E guard — the preview card does not outlive its virtualised row (R162 × R165)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a row whose window unmounts closes its open card', async () => {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const b = makeProject({ id: 'p_b', name: '项目 B' })
    const sessions = [...groupFixture(a, 100), ...groupFixture(b, 100, 100)]
    const harness = renderSidebar(sessions, [a, b])
    const title = screen.getByText('项目 A 会话 99', { selector: '[data-part="session-preview-trigger"]' })
    fireEvent.pointerEnter(title)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).not.toBeNull()
    // Drop the row: its unmount removes the card from the group (W-E behaviour).
    act(() => {
      harness.rerender(sessions.filter((session) => session.title !== '项目 A 会话 99'))
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).toBeNull()
  })

  it('scrolling the virtualised list closes the open card (scroll reset + window swap)', async () => {
    const a = makeProject({ id: 'p_a', name: '项目 A' })
    const b = makeProject({ id: 'p_b', name: '项目 B' })
    const sessions = [...groupFixture(a, 100), ...groupFixture(b, 100, 100)]
    const { view } = renderSidebar(sessions, [a, b])
    const title = screen.getByText('项目 A 会话 99', { selector: '[data-part="session-preview-trigger"]' })
    fireEvent.pointerEnter(title)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(document.querySelector('[data-part="session-preview-card"]')).not.toBeNull()
    scrollWindow(view, 100 * ROW_HEIGHT)
    expect(document.querySelector('[data-part="session-preview-card"]')).toBeNull()
    expect(screen.queryByText('项目 A 会话 99')).toBeNull()
  })
})
