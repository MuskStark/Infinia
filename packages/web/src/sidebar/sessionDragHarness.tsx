/*
 * Shared harness for the W-F drag tests (card W-F): fixtures, the jsdom
 * geometry stubs (W-B's recipe — every row's rect is stubbed 32px tall at
 * hand-assigned tops, the scroller's box on its instance) and the provider
 * wrapper that renders the REAL sidebar under Api + QueryClient + ToastHost
 * with an active sessions-list observer, so a drop's invalidation visibly
 * refetches. Not a test file (vitest only runs *.test.*).
 */
import { fireEvent, render, screen } from '@testing-library/react'
import type { RenderResult } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import type { ReactNode } from 'react'
import { ToastHost } from '@infinia/v2-ui'
import type { Api } from '@infinia/v2-client'
import type { Project, Session, SessionList } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { SESSIONS_QUERY_KEY, useSessionsQuery } from '../chat/session/queries.js'
import { SessionSidebar, type SessionRuntimeStatus } from './SessionSidebar.js'

const ROW_HEIGHT = 32

let sessionSequence = 0

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

let projectSequence = 0

/** Test isolation: resets the fixture id sequences between tests. */
export function resetDragFixtures(): void {
  sessionSequence = 0
  projectSequence = 0
}

export function makeSession(overrides: Partial<Session>): Session {
  sessionSequence += 1
  return {
    id: `s_drag_${String(sessionSequence).padStart(3, '0')}`,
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

export function makeProject(overrides: Partial<Project>): Project {
  projectSequence += 1
  return {
    id: `p_drag_${String(projectSequence).padStart(3, '0')}`,
    name: `项目 ${projectSequence}`,
    directory: `/tmp/proj-${projectSequence}`,
    createdAt: '2026-12-09T08:00:00Z',
    updatedAt: '2026-12-09T08:00:00Z',
    ...overrides,
  }
}

export const PROJECT_A = (): Project => makeProject({ id: 'p_a', name: '项目 A', directory: '/tmp/proj-a' })
export const PROJECT_B = (): Project => makeProject({ id: 'p_b', name: '项目 B', directory: '/tmp/proj-b' })

/**
 * The acceptance's ordered fixture: U2(5), U1(10) ordered, A never ordered
 * (newest) — the three-tier DOM order is U2, U1, A.
 */
export function orderedFixture(): Session[] {
  const u2 = makeSession({ title: 'U2', projectId: 'p_a', order: 5, updatedAt: minutesAgo(60) })
  const u1 = makeSession({ title: 'U1', projectId: 'p_a', order: 10, updatedAt: minutesAgo(50) })
  const a = makeSession({ title: 'A', projectId: 'p_a', updatedAt: minutesAgo(1) })
  return [u2, u1, a]
}

// ─── jsdom geometry stubs ───

function rectOf(top: number, height: number): DOMRect {
  return { top, bottom: top + height, height, width: 260, left: 0, right: 260, x: 0, y: top } as unknown as DOMRect
}

/** Pins one row's box at `top` × 32px (drop math reads midpoints). */
function stubRowRect(row: Element, top: number): void {
  Object.defineProperty(row, 'getBoundingClientRect', {
    configurable: true,
    value: () => rectOf(top, ROW_HEIGHT),
  })
}

/** Pins the scroller's viewport box (the drop must land inside it). */
function stubScrollerRect(view: RenderResult): void {
  const scroller = view.container.querySelector('aside div.overflow-y-auto') as HTMLElement
  Object.defineProperty(scroller, 'getBoundingClientRect', {
    configurable: true,
    value: () => rectOf(0, 480),
  })
}

export function rowOf(title: string): HTMLElement {
  const row = screen.getByText(title).closest('[data-part="session-row"]')
  if (row === null) throw new Error(`no session row for ${title}`)
  return row as HTMLElement
}

/** Assigns rect tops to the rows in the given order (stacked 32px apart). */
export function stackRects(tops: Array<[string, number]>): void {
  for (const [title, top] of tops) stubRowRect(rowOf(title), top)
}

// ─── the provider harness ───

export interface DragHarness {
  view: RenderResult
  client: QueryClient
  update: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
  onSelect: ReturnType<typeof vi.fn>
}

/**
 * Renders the real sidebar under Api + QueryClient + ToastHost with a probe
 * `useSessionsQuery` observer, so the drop's invalidation visibly refetches
 * the list. `listResult`/`updateResult` shape the failure paths.
 */
export function renderDragSidebar(
  sessions: Session[],
  options: {
    projects?: Project[]
    updateResult?: Promise<Session>
    listResult?: Promise<SessionList>
    onSelect?: (sessionId: string) => void
  } = {},
): DragHarness {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData<SessionList>(SESSIONS_QUERY_KEY, { items: sessions, nextCursor: null })
  const update = vi.fn().mockReturnValue(
    options.updateResult ?? Promise.resolve(sessions[0] ?? makeSession({})),
  )
  const list = vi.fn().mockReturnValue(
    options.listResult ?? Promise.resolve<SessionList>({ items: sessions, nextCursor: null }),
  )
  const api = {
    sessions: {
      updateSession: update,
      listSessions: list,
      preview: vi.fn().mockResolvedValue({ firstUserText: null, lastAssistantText: null }),
    },
  } as unknown as Api
  const onSelect = vi.fn(options.onSelect)
  function Probe(): ReactNode {
    useSessionsQuery()
    return null
  }
  const view = render(
    <ApiProvider api={api}>
      <QueryClientProvider client={client}>
        <ToastHost labels={{ close: '关闭' }}>
          <Probe />
          <SessionSidebar
            sessions={sessions}
            projects={options.projects ?? [PROJECT_A()]}
            hostRootPath={null}
            statusOf={(): SessionRuntimeStatus => 'idle'}
            activeSessionId={null}
            onSelect={onSelect}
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
        </ToastHost>
      </QueryClientProvider>
    </ApiProvider>,
  )
  stubScrollerRect(view)
  return { view, client, update, list, onSelect }
}

export function typeQuery(query: string): void {
  const input = document.querySelector('[data-part="session-search"]') as HTMLInputElement
  fireEvent.change(input, { target: { value: query } })
}

/**
 * The Cherry drag gesture: pointerdown on the row, an ≥8px move to activate,
 * a move onto the drop point, pointerup.
 */
export function dragTo(row: HTMLElement, fromY: number, points: number[]): void {
  fireEvent.pointerDown(row, { button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: fromY })
  for (const y of points) fireEvent.pointerMove(window, { pointerId: 1, clientX: 100, clientY: y })
  fireEvent.pointerUp(window, { pointerId: 1, clientX: 100, clientY: points[points.length - 1] ?? fromY })
}
