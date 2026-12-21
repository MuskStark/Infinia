// Card P3 acceptance, component half (specs/web R111–R112): the column is
// project-driven — an enabled「＋ 新建项目」header button, a「⋯」header menu
// (collapse/expand all projects), project groups in server order each with a
// chevron-collapse, a hover「⋯」menu (新建对话/复制目录路径/重命名/删除) and a
// 常驻「＋ 新对话」row, sessions nested flat (R82 row anatomy unchanged,
// pinned-first, no date buckets), legacy sessions in the host-root project or
// the trailing 未归属对话 group, and pointer drag resize/persist (R82
// unchanged). Radix's portals need two jsdom shims (ResizeObserver,
// pointer capture).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, Session } from '@infinia/v2-protocol'
import { initI18n } from '../i18n/index.js'
import {
  SessionSidebar,
  type SessionRuntimeStatus,
  type SessionSidebarProps,
} from './SessionSidebar.js'
import {
  PROJECT_COLLAPSE_STORAGE_KEY,
  resetCollapsedProjectsForTests,
} from './projectCollapse.js'
import { DEFAULT_SIDEBAR_WIDTH, SIDEBAR_WIDTH_STORAGE_KEY, resetSidebarWidthStoreForTests } from './width.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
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
  props: SessionSidebarProps
  rowOf: (title: string) => HTMLElement
}

function renderSidebar(
  sessions: Session[],
  overrides: Partial<SessionSidebarProps> = {},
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
  const rowOf = (title: string): HTMLElement => {
    // Card V-H: the session row is a div[role=button], not a <button>.
    const row = screen.getByText(title).closest('[data-part="session-row"]')
    if (!row) throw new Error(`no session row for ${title}`)
    return row as HTMLElement
  }
  return { view, props, rowOf }
}

function openRowMenu(row: HTMLElement): void {
  fireEvent.contextMenu(row)
}

/** Opens a Radix dropdown via keyboard activation (jsdom cannot synthesize clicks on triggers). */
function openDropdown(trigger: HTMLElement): void {
  fireEvent.keyDown(trigger, { key: 'Enter' })
}

const PROJECT_A = (): Project => makeProject({ id: 'p_a', name: '项目 A', directory: '/tmp/proj-a' })
const PROJECT_B = (): Project => makeProject({ id: 'p_b', name: '项目 B', directory: '/tmp/proj-b' })

describe('SessionSidebar header row (R111)', () => {
  it('renders the enabled 新建项目 button that fires onNewProject', async () => {
    const onNewProject = vi.fn()
    renderSidebar([makeSession({ projectId: 'p_a' })], { onNewProject }, [PROJECT_A()])
    const addProject = screen.getByRole('button', { name: '新建项目' })
    expect(addProject.getAttribute('disabled')).toBeNull()
    expect(addProject.getAttribute('data-part')).toBe('sidebar-add-project')
    fireEvent.click(addProject)
    expect(onNewProject).toHaveBeenCalledTimes(1)
    // The retired 添加智能体 placeholder never renders again.
    expect(screen.queryByRole('button', { name: '添加智能体' })).toBeNull()
  })

  it('renders the ⋯ header menu with collapse-all / expand-all projects (E218)', async () => {
    renderSidebar([], {}, [PROJECT_A(), PROJECT_B()])
    openDropdown(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '折叠所有项目' }))
    expect(JSON.parse(localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY) ?? '[]')).toEqual(
      expect.arrayContaining(['p_a', 'p_b']),
    )
    openDropdown(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '展开所有项目' }))
    expect(localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY)).toBe('[]')
  })

  it('折叠所有项目 hides every session and 新对话 row (E218)', () => {
    const a = PROJECT_A()
    const b = PROJECT_B()
    renderSidebar([makeSession({ title: 'B 内会话', projectId: 'p_b' })], {}, [a, b])
    openDropdown(screen.getByRole('button', { name: '更多' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '折叠所有项目' }))
    expect(screen.queryByText('B 内会话')).toBeNull()
    expect(screen.queryAllByTestId('project-new-session')).toHaveLength(0)
  })
})

describe('SessionSidebar project groups (R111/E217)', () => {
  it('renders groups in server order with sessions nested, pinned first, ordered ahead of never-ordered (R163)', () => {
    const a = PROJECT_A()
    const b = PROJECT_B()
    const aPinned = makeSession({ title: 'A 置顶', projectId: 'p_a', pinned: true, updatedAt: minutesAgo(90) })
    // specs/web R163 (card W-F): within the group, sessions with `order`
    // ascend ahead of the never-ordered ones (which keep recency).
    const aOld = makeSession({ title: 'A 三天前', projectId: 'p_a', order: 10, updatedAt: minutesAgo(3 * 24 * 60) })
    const aNew = makeSession({ title: 'A 刚刚', projectId: 'p_a', order: 20, updatedAt: minutesAgo(1) })
    const bOnly = makeSession({ title: 'B 会话', projectId: 'p_b', updatedAt: minutesAgo(5) })
    const { view } = renderSidebar([aPinned, bOnly, aNew, aOld], {}, [a, b])
    const groups = view.container.querySelectorAll('[data-part="project-group"]')
    expect(Array.from(groups).map((group) => group.getAttribute('data-project-id'))).toEqual(['p_a', 'p_b'])
    const ids = view.container.querySelectorAll('[data-session-id]')
    expect(Array.from(ids).map((node) => node.getAttribute('data-session-id'))).toEqual([
      aPinned.id,
      aOld.id,
      aNew.id,
      bOnly.id,
    ])
    // No date bucket headers anywhere (今天/昨天/更早 never render).
    for (const label of ['今天', '昨天', '更早']) {
      expect(screen.queryByText(label)).toBeNull()
    }
  })

  it('renders an empty project as a bare group with its 新对话 row', () => {
    renderSidebar([], {}, [PROJECT_A()])
    expect(document.querySelector('[data-part="project-group"][data-project-id="p_a"]')).not.toBeNull()
    expect(screen.getAllByTestId('project-new-session')).toHaveLength(1)
  })

  it('keeps the R82 session anatomy: active pill, archived dimmed, right-click menu', async () => {
    const a = PROJECT_A()
    const active = makeSession({ title: '打开的会话', projectId: 'p_a' })
    const archived = makeSession({ title: '已归档会话', projectId: 'p_a', archived: true, updatedAt: minutesAgo(900) })
    const onArchive = vi.fn()
    renderSidebar([active, archived], { activeSessionId: active.id, onArchive }, [a])
    const activeRow = screen.getByText('打开的会话').closest('[data-part="session-row"]')
    expect(activeRow?.getAttribute('aria-current')).toBe('page')
    // Card U-A (Cherry resourceListLayout.ts selected row): the selected
    // fill is the --bg-hover neutral (was --bg-muted).
    expect(activeRow?.className).toContain('bg-[color:var(--bg-hover)]')
    expect(activeRow?.className).not.toContain('bg-[color:var(--bg-muted)]')
    const archivedRow = screen.getByText('已归档会话').closest('[data-part="session-row"]')
    expect(archivedRow?.getAttribute('data-archived')).toBe('true')
    expect(archivedRow?.className).toContain('opacity-55')
    openRowMenu(screen.getByText('打开的会话').closest('[data-part="session-row"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '归档' }))
    expect(onArchive).toHaveBeenCalledWith(active.id)
  })
})

describe('SessionSidebar per-project rows (R111)', () => {
  it('the project row chevron collapses its sessions, persisted per project', () => {
    const a = PROJECT_A()
    renderSidebar([makeSession({ title: 'A 会话', projectId: 'p_a' })], {}, [a])
    const row = screen.getByRole('button', { name: /项目 A/ })
    expect(row.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(row)
    expect(screen.queryByText('A 会话')).toBeNull()
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(JSON.parse(localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY) ?? '[]')).toEqual(['p_a'])
    fireEvent.click(row)
    expect(screen.getByText('A 会话')).toBeTruthy()
  })

  it('the 新对话 row fires onNewSessionInProject with the project id', async () => {
    const onNewSessionInProject = vi.fn()
    renderSidebar([], { onNewSessionInProject }, [PROJECT_A()])
    fireEvent.click(screen.getAllByTestId('project-new-session')[0]!)
    expect(onNewSessionInProject).toHaveBeenCalledWith('p_a')
  })

  it('the hover ⋯ project menu exposes 新建对话/复制目录路径/重命名/删除', async () => {
    const a = PROJECT_A()
    const onNewSessionInProject = vi.fn()
    const onCopyProjectPath = vi.fn()
    const onRenameProject = vi.fn()
    const onDeleteProject = vi.fn()
    renderSidebar([], { onNewSessionInProject, onCopyProjectPath, onRenameProject, onDeleteProject }, [a])
    openDropdown(document.querySelector('[data-part="project-menu"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '新建对话' }))
    expect(onNewSessionInProject).toHaveBeenCalledWith('p_a')
    openDropdown(document.querySelector('[data-part="project-menu"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制目录路径' }))
    expect(onCopyProjectPath).toHaveBeenCalledWith('p_a')
    openDropdown(document.querySelector('[data-part="project-menu"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    expect(onRenameProject).toHaveBeenCalledWith('p_a')
    openDropdown(document.querySelector('[data-part="project-menu"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    expect(onDeleteProject).toHaveBeenCalledWith('p_a')
  })
})

describe('SessionSidebar legacy sessions (R112/E219)', () => {
  it('renders legacy sessions under the host-root project group', () => {
    const host = makeProject({ id: 'p_host', name: 'host-ws', directory: '/tmp/host-ws' })
    renderSidebar([makeSession({ title: '旧会话', updatedAt: minutesAgo(3) })], {}, [host], '/tmp/host-ws')
    const group = document.querySelector('[data-part="project-group"][data-project-id="p_host"]')
    expect(group?.textContent).toContain('旧会话')
    // No trailing unassigned group.
    expect(document.querySelector('[data-part="project-group-unassigned"]')).toBeNull()
  })

  it('trails the 未归属对话 group when no project matches the host root', () => {
    const a = PROJECT_A()
    const { view } = renderSidebar([makeSession({ title: '旧会话', updatedAt: minutesAgo(3) })], {}, [a], '/tmp/host-ws')
    const groups = view.container.querySelectorAll('[data-project-id]')
    expect(groups[groups.length - 1]?.getAttribute('data-project-id')).toBe('__unassigned__')
    expect(groups[groups.length - 1]?.getAttribute('data-part')).toBe('project-group-unassigned')
    expect(groups[groups.length - 1]?.textContent).toContain('未归属对话')
    expect(groups[groups.length - 1]?.textContent).toContain('旧会话')
  })
})

describe('SessionSidebar empty state', () => {
  it('shows 没有项目 when there are no projects and no sessions', () => {
    renderSidebar([])
    expect(screen.getByText('没有项目')).toBeTruthy()
  })
})

describe('SessionSidebar width (R82 band-shared store, unchanged by P3)', () => {
  it('defaults to 275px and resizes by pointer drag within min/max, persisting the release', () => {
    const { view } = renderSidebar([], {}, [PROJECT_A()])
    const aside = view.container.querySelector('aside') as HTMLElement
    const handle = screen.getByLabelText('拖动调整宽度')
    expect(aside.style.width).toBe('275px') // R127 ④ (E244): default 210 → 275

    fireEvent.pointerDown(handle, { button: 0, clientX: 275 })
    fireEvent.pointerMove(window, { clientX: 330 })
    expect(aside.style.width).toBe('330px')
    fireEvent.pointerUp(window, { clientX: 330 })
    expect(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)).toBe('330')

    fireEvent.pointerDown(handle, { button: 0, clientX: 330 })
    fireEvent.pointerMove(window, { clientX: 50 })
    expect(aside.style.width).toBe('200px') // clamped to the minimum
    fireEvent.pointerUp(window, { clientX: 50 })
    expect(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)).toBe('200')
  })
})

// R41 tail: a never-messaged session carries `title: ''` — its row still
// shows the localized 新会话 fallback inside its project group.
describe('empty session title fallback (specs/web R41)', () => {
  it('renders 新会话 as the row title when session.title is empty', () => {
    const empty = makeSession({ title: '', projectId: 'p_a' })
    renderSidebar([empty], {}, [PROJECT_A()])
    expect(screen.getByText('新会话').closest('[data-part="session-row"]')?.getAttribute('data-session-id')).toBe(empty.id)
  })
})

// E244 (specs/web R127 ④, card R9.3): the list column wears the Cherry
// resource-list look — 275px default, hairline 0.5px right border on the
// page background, and 32px rounded rows (card U-A brought the project
// rows to the same 32px/13px anatomy).
describe('chat narrow column (specs/web R127 ④, card R9.3)', () => {
  it('defaults the column width to 275px (E244)', () => {
    expect(DEFAULT_SIDEBAR_WIDTH).toBe(275)
  })

  it('paints the column on the page background with a hairline right border (E244)', () => {
    const { view } = renderSidebar([], {}, [PROJECT_A()])
    const aside = view.container.querySelector('aside')
    if (aside === null) throw new Error('sidebar root missing')
    expect(aside.className).toContain('border-r-[0.5px]')
    expect(aside.className).toContain('bg-[color:var(--bg)]')
    expect(aside.className).not.toContain('bg-[color:var(--bg-subtle)]')
  })

  it('renders 32px rounded session rows without the old vertical padding (E244)', () => {
    renderSidebar([makeSession({ projectId: 'p_a' })], {}, [PROJECT_A()])
    const row = document.querySelector('[data-part="session-row"]')
    if (row === null) throw new Error('session row missing')
    expect(row.className).toContain('h-8')
    expect(row.className).toContain('rounded-lg')
    expect(row.className).not.toContain('py-1.5')
  })
})

// Card U-A (2026-12-14, Cherry resource-list alignment: TopicListBody,
// ConversationRowStatus, ResourceListGroups, resourceListLayout, ResourceList)
// — group headers at 32px/13px with a hover-revealed chevron, idle rows with
// NO marker, an empty 24px leading slot, the selected row on --bg-hover with
// a font-medium title, the 32px header row with a 30px「⋯」trigger, the
// centred py-10 empty state, and the borderless 24px rename input.
// Hidden-until-hover is asserted via classes: jsdom has no hover.
describe('card U-A row anatomy (Cherry resource-list alignment)', () => {
  it('idle rows render no status marker (Cherry TopicListBody: nothing when idle)', () => {
    renderSidebar([makeSession({ projectId: 'p_a' })], {}, [PROJECT_A()])
    const row = document.querySelector('[data-part="session-row"]')
    expect(row).not.toBeNull()
    expect(row?.querySelector('[role="img"]')).toBeNull()
  })

  it('the leading slot is an empty 24px block — the pastel id square is gone', () => {
    renderSidebar([makeSession({ projectId: 'p_a' })], {}, [PROJECT_A()])
    const slot = document.querySelector('[data-part="session-avatar"]')
    expect(slot).not.toBeNull()
    expect(slot?.className).toContain('h-6')
    expect(slot?.className).toContain('w-6'); expect(slot?.className).toContain('shrink-0')
    expect(slot?.getAttribute('style')).toBeNull(); expect(slot?.childElementCount).toBe(0)
  })

  it('running spins a 12px marker, awaiting approval wears a warning pill, cancelled a danger glyph', () => {
    const running = makeSession({ title: '运行中的会话', projectId: 'p_a' })
    const approval = makeSession({ title: '待批准的会话', projectId: 'p_a' })
    const cancelled = makeSession({ title: '已取消的会话', projectId: 'p_a' })
    const statuses: Record<string, SessionRuntimeStatus> = {
      [running.id]: 'running',
      [approval.id]: 'awaiting-approval',
      [cancelled.id]: 'cancelled',
    }
    renderSidebar([running, approval, cancelled], { statusOf: (id) => statuses[id] ?? 'idle' }, [PROJECT_A()])
    const markerOf = (title: string): Element | null | undefined =>
      screen.getByText(title).closest('[data-part="session-row"]')?.querySelector('[role="img"]')

    const spin = markerOf('运行中的会话')
    expect(spin?.getAttribute('aria-label')).toBe('运行中')
    expect(spin?.className).toContain('h-3'); expect(spin?.className).toContain('w-3')
    expect(spin?.className).toContain('animate-spin')

    const pill = markerOf('待批准的会话')
    expect(pill?.getAttribute('aria-label')).toBe('等待批准'); expect(pill?.textContent).toBe('等待批准')
    expect(pill?.className).toContain('rounded-full')
    // Card V-D (R154 / E277): the awaiting pill leaves the brand colours for
    // the warning pair (--warning-soft fill, --warning text).
    expect(pill?.className).toContain('bg-[color:var(--warning-soft)]'); expect(pill?.className).toContain('text-[color:var(--warning)]')
    expect(pill?.className).not.toContain('--accent')
    expect(pill?.className).toContain('text-[10px]')

    const danger = markerOf('已取消的会话')
    expect(danger?.getAttribute('aria-label')).toBe('已取消')
    expect(danger?.className).toContain('h-3'); expect(danger?.className).toContain('text-[color:var(--danger)]')
    expect(danger?.querySelector('svg')).not.toBeNull()
  })

  it('group header rows are 32px with a 13px normal-weight --text title', () => {
    renderSidebar([], {}, [PROJECT_A()])
    const row = document.querySelector('[data-part="project-row"]')
    expect(row).not.toBeNull()
    expect(row?.className).toContain('h-8'); expect(row?.className).not.toContain('h-7')
    expect(row?.className).toContain('text-[length:var(--fs-13)]')
    expect(row?.className).toContain('font-normal'); expect(row?.className).not.toContain('font-medium')
    expect(row?.className).toContain('text-[color:var(--text)]'); expect(row?.className).not.toContain('text-[color:var(--text-2)]')
  })

  it('the group chevron is hidden until hover/focus and rotates 90° while expanded', () => {
    renderSidebar([], {}, [PROJECT_A()])
    const chevron = document.querySelector('[data-part="project-chevron"]')
    expect(chevron).not.toBeNull()
    expect(chevron?.className).toContain('opacity-0')
    expect(chevron?.className).toContain('group-hover/project:opacity-100'); expect(chevron?.className).toContain('group-focus-within/project:opacity-100')
    expect(chevron?.className).toContain('rotate-90'); expect(chevron?.className).toContain('[&_svg]:h-3.5')
    // Collapsed: the same glyph sits at 0°.
    fireEvent.click(screen.getByRole('button', { name: /项目 A/ }))
    const collapsed = document.querySelector('[data-part="project-chevron"]')
    expect(collapsed?.className).not.toContain('rotate-90'); expect(collapsed?.className).toContain('opacity-0')
  })

  it('the selected row fills --bg-hover and sets its title in font-medium', () => {
    const selected = makeSession({ title: '选中的会话', projectId: 'p_a' })
    const other = makeSession({ title: '旁观的会话', projectId: 'p_a' })
    renderSidebar([selected, other], { activeSessionId: selected.id }, [PROJECT_A()])
    // Token split: the hover variant (`hover:bg-…`) shares the substring, so
    // the selected fill must be asserted as a whole class token.
    const classesOf = (element: Element | null): string[] => (element?.className ?? '').split(' ')
    expect(classesOf(screen.getByText('选中的会话').closest('[data-part="session-row"]'))).toContain('bg-[color:var(--bg-hover)]')
    expect(screen.getByText('选中的会话').className).toContain('font-medium')
    const otherRow = screen.getByText('旁观的会话').closest('[data-part="session-row"]')
    expect(classesOf(otherRow)).not.toContain('bg-[color:var(--bg-hover)]'); expect(classesOf(otherRow)).toContain('hover:bg-[color:var(--bg-hover)]')
    expect(screen.getByText('旁观的会话').className).not.toContain('font-medium')
  })

  it('the header row entry is 32px/13px in --text with a 24px leading slot, the ⋯ trigger 30px with an 18px glyph', () => {
    renderSidebar([], {}, [PROJECT_A()])
    const add = document.querySelector('[data-part="sidebar-add-project"]')
    expect(add).not.toBeNull()
    expect(add?.className).toContain('min-h-8'); expect(add?.className).not.toContain('h-7')
    expect(add?.className).toContain('text-[length:var(--fs-13)]'); expect(add?.className).toContain('text-[color:var(--text)]')
    expect(add?.firstElementChild?.className).toContain('h-6'); expect(add?.firstElementChild?.className).toContain('w-6')
    const more = document.querySelector('[data-part="sidebar-more"]')
    expect(more).not.toBeNull()
    expect(more?.className).toContain('h-[30px]'); expect(more?.className).toContain('w-[30px]')
    expect(more?.className).toContain('[&_svg]:h-[18px]'); expect(more?.className).toContain('[&_svg]:w-[18px]')
  })

  it('the empty state is centred with py-10 in 12px --text-3', () => {
    renderSidebar([])
    const empty = screen.getByText('没有项目')
    expect(empty.className).toContain('py-10'); expect(empty.className).toContain('text-center')
    expect(empty.className).toContain('items-center'); expect(empty.className).toContain('justify-center')
    expect(empty.className).toContain('text-[length:var(--fs-12)]'); expect(empty.className).toContain('text-[color:var(--text-3)]')
    expect(empty.className).not.toContain('py-3')
  })

  it('the inline rename editor is a borderless transparent 24px input in the row text style', async () => {
    renderSidebar([makeSession({ title: '待重命名会话', projectId: 'p_a' })], {}, [PROJECT_A()])
    openRowMenu(screen.getByText('待重命名会话').closest('[data-part="session-row"]') as HTMLElement)
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = document.querySelector('[data-renaming="true"] input') as HTMLInputElement
    expect(input).not.toBeNull()
    expect(input.className).toContain('h-6'); expect(input.className).not.toContain('h-8')
    expect(input.className).toContain('border-0'); expect(input.className).toContain('bg-transparent')
    expect(input.className).not.toContain('border '); expect(input.className).toContain('px-0')
    expect(input.className).toContain('text-[length:var(--fs-13)]'); expect(input.className).toContain('text-[color:var(--text)]')
    fireEvent.keyDown(input, { key: 'Escape' })
  })
})
