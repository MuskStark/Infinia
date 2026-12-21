/*
 * Project-driven session list bar (specs/web R111–R112, card P3; card F1.3
 * built the column, card U4 reshaped it to the Cherry reference, card U14
 * removed its collapse).
 *
 * Ported from Cherry Studio (AGPL-3.0), main@d8130a121a27e6cab56139b4d9b5ea42b7b25cca:
 *   - src/renderer/components/Sidebar/Sidebar.tsx — the panel shell: header
 *     row, scroll region, empty-state slot, and the resize handle on the
 *     right edge with its hover-reveal line.
 *   - src/renderer/components/Sidebar/SidebarList.tsx — the list-of-rows
 *     structure and context-menu wiring (see SessionRow).
 * Modified by Infinia, 2026: the upstream data (shortcut registry, window
 * chrome, footer, icon band) is replaced entirely by injected props — the
 * sessions array, a statusOf lookup, and per-action callbacks; grouping,
 * status dots, collapse and localStorage width persistence are new, icons
 * are drawn locally, and every visible string is i18n. Card U4 (R82) made
 * the column one flat pinned-first list with a disabled「添加智能体」
 * placeholder header; card U14 (R106) removed the column's own collapse.
 * Rewritten (card P3, R111): the column is PROJECT-driven — the header row
 * is an enabled「＋ 新建项目」button plus a「⋯」menu (折叠/展开所有项目),
 * and the body lists project groups (server R5 order) each with a project
 * row (chevron collapse + hover「⋯」menu), an always-visible「＋ 新对话」
 * row and its sessions nested flat (R82 row anatomy, pinned-first, no date
 * buckets). Legacy sessions (R112) ride the host-root project or trail in
 * the 未归属对话 group. Collapse state persists per project
 * (projectCollapse.ts). Width handling (R82 band-shared store) is unchanged.
 * Card W-E (2026-12-15, specs/web R162/R164): a search field under the header
 * row (client-side title filtering per group, 没有匹配的会话 empty state) and
 * the hover-preview group provider — one preview card per sidebar, retracted
 * on scroll / pointer-down of the list.
 * Card W-F (2026-12-15, specs/web R163/R165): drag reorder inside each group's
 * pinned/unpinned source list (the whole row is the handle; the drop PATCHes
 * `order` once through sessionOrder.ts; a filtered list never drags) and the
 * R165 row-matrix virtualisation above the 120-row threshold — group headers
 * and the 新对话 rows ride the matrix as measured rows, while the search
 * field and the empty states stay outside it; below the threshold the DOM is
 * today's exact structure. While a drag is in progress or right after one,
 * the preview group is gated so the hover card cannot open.
 */
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, type SessionStatusTone } from '@infinia/v2-ui'
import type { Project, Session } from '@infinia/v2-protocol'

import { UNASSIGNED_GROUP_ID, buildProjectGroups, type ProjectSessionGroup } from './projects.js'
import { titleMatchesQuery } from './grouping.js'
import { useCollapsedProjects } from './projectCollapse.js'
import { sessionPreviewGroupContext, useSessionPreviewGroupController, type SessionPreviewGroupValue } from './sessionPreview.js'
import { SessionDragContext, useSessionDragReorder, type DragRowScope } from './useSessionDragReorder.js'
import {
  SIDEBAR_GROUP_ESTIMATE_PX,
  SIDEBAR_ROW_ESTIMATE_PX,
  useSidebarVirtualRows,
} from './useSidebarVirtualRows.js'
import { useSessionReorder } from './sessionOrder.js'
import { MoreIcon, NewSessionIcon } from './icons.js'
import { ProjectRow } from './ProjectRow.js'
import { SessionRow } from './SessionRow.js'
import { SessionSearch } from './SessionSearch.js'
import { useSidebarWidth } from './width.js'

/**
 * The flattened render matrix (R165): one entry per project group (its
 * ProjectRow: header + 新对话 row — measured as one block) and one per
 * session row, in visual order. The virtual window and the drag machine both
 * read it.
 */
type SidebarMatrixEntry =
  | { kind: 'group'; group: ProjectSessionGroup; expanded: boolean }
  | { kind: 'session'; group: ProjectSessionGroup; session: Session }

/**
 * Live status of one session, projected from the shell's SessionView.
 * `idle`/`running`/`awaiting-approval` come from the protocol Session;
 * `cancelled` is the client-side SessionView extension.
 */
export type SessionRuntimeStatus = 'idle' | 'running' | 'awaiting-approval' | 'cancelled'

export interface SessionSidebarProps {
  /** Full session list from `GET /sessions` (archived included). */
  sessions: Session[]
  /** All projects from `GET /projects` (R5 order). */
  projects: Project[]
  /** The host-bound root (`GET /workspace`); legacy sessions ride it (R112). */
  hostRootPath: string | null | undefined
  /** Maps a session id to its live status; drives the row's status marker. */
  statusOf: (sessionId: string) => SessionRuntimeStatus
  /** The session shown in the content area, if any. */
  activeSessionId: string | null
  onSelect: (sessionId: string) => void
  onPin: (sessionId: string) => void
  onUnpin: (sessionId: string) => void
  onArchive: (sessionId: string) => void
  onRename: (sessionId: string, title: string) => void
  /** No confirmation here — the shell owns the confirm dialog (F1.4). */
  onDelete: (sessionId: string) => void
  /** R114: create-or-reuse inside a project; `null` = the default resolution. */
  onNewSessionInProject: (projectId: string | null) => void
  /** R113: open the new-project dialog. */
  onNewProject: () => void
  onCopyProjectPath: (projectId: string) => void
  onRenameProject: (projectId: string) => void
  onDeleteProject: (projectId: string) => void
}

/** Protocol status → marker tone (spinner / accent pill / danger glyph / none). */
const STATUS_TONES: Record<SessionRuntimeStatus, SessionStatusTone> = {
  running: 'running',
  'awaiting-approval': 'awaiting-approval',
  idle: 'ok',
  cancelled: 'neutral',
}

/**
 * Card U-A (Cherry `ResourceList.tsx` HeaderItem / `button.tsx` icon-navbar):
 * the header's「⋯」trigger is a 30px icon button with an 18px glyph.
 */
const HEAD_BUTTON_CLASS =
  'flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[18px] [&_svg]:w-[18px]'

/**
 * Card U-A (Cherry `TopicListBody.tsx` empty fallback): centred, py-10, 12px,
 * --text-3 — the zero-search-matches state rides the same layout (R164).
 */
const EMPTY_STATE_CLASS =
  'mx-auto flex h-full w-full items-center justify-center px-5 py-10 text-center text-[length:var(--fs-12)] text-[color:var(--text-3)]'

export function SessionSidebar({

  sessions,
  projects,
  hostRootPath,
  statusOf,
  activeSessionId,
  onSelect,
  onPin,
  onUnpin,
  onArchive,
  onRename,
  onDelete,
  onNewSessionInProject,
  onNewProject,
  onCopyProjectPath,
  onRenameProject,
  onDeleteProject,
}: SessionSidebarProps) {
  const { t } = useTranslation()
  const { width, startResize } = useSidebarWidth()
  const collapsed = useCollapsedProjects()
  // Card W-E (R164): the sidebar search — one lifted query, filtered
  // client-side below; the field never scrolls away.
  const [query, setQuery] = useState('')
  const trimmedQuery = query.trim()
  // Card W-E (R162): one hover-preview card per sidebar.
  const previews = useSessionPreviewGroupController()
  // Card W-F (R163/R165): the scroll region is both the drag machine's root
  // and the virtualiser's scroll element (by ref — no selector, no DOM change).
  const scrollerRef = useRef<HTMLDivElement | null>(null)

  // R111/R112: projects keep the server order; sessions group flat per
  // project (pinned-first), legacy ones ride the host-root project or the
  // trailing 未归属对话 group. R164: a non-empty query then filters every
  // group's sessions by TITLE — a group with no matching session disappears
  // whole (the 新对话 row belongs to a matched project, not to the filter).
  const groups = useMemo(() => {
    const built = buildProjectGroups(projects, sessions, hostRootPath ?? null)
    if (trimmedQuery === '') return built
    return built
      .map((group) => ({
        ...group,
        sessions: group.sessions.filter((session) => titleMatchesQuery(session, trimmedQuery)),
      }))
      .filter((group) => group.sessions.length > 0)
  }, [projects, sessions, hostRootPath, trimmedQuery])
  const groupIds = useMemo(() => groups.map((group) => group.id), [groups])

  // Card W-F (R163): the sessions matrix in visual order — the drag machine
  // derives each row's SOURCE LIST (same group AND pinned state) from it.
  const dragRows = useMemo<DragRowScope[]>(
    () =>
      groups.flatMap((group) =>
        group.sessions.map((session) => ({
          sessionId: session.id,
          groupId: group.id,
          pinned: session.pinned,
          order: session.order,
        })),
      ),
    [groups],
  )
  const reorder = useSessionReorder()
  // R163 (dispatcher decision): while a search filter is active the rows
  // simply do not drag — a filtered list is not the real order.
  const drag = useSessionDragReorder({
    dragRows,
    rootRef: scrollerRef,
    scrollerRef,
    onDrop: (sessionId, order) => reorder.reorder(sessionId, order),
    onActivate: previews.reset,
    enabled: trimmedQuery === '',
  })

  // Card W-F (R165): the flattened render matrix; the window runs over the
  // entries while the threshold compares ROWS (an expanded group entry is
  // two rows: the header and its 新对话 row).
  const matrix = useMemo<SidebarMatrixEntry[]>(() => {
    const entries: SidebarMatrixEntry[] = []
    for (const group of groups) {
      const expanded = !collapsed.isCollapsed(group.id)
      entries.push({ kind: 'group', group, expanded })
      if (expanded) {
        for (const session of group.sessions) entries.push({ kind: 'session', group, session })
      }
    }
    return entries
  }, [groups, collapsed])
  const rowCount = useMemo(
    () =>
      matrix.reduce(
        (count, entry) => count + (entry.kind === 'session' ? 1 : entry.expanded ? 2 : 1),
        0,
      ),
    [matrix],
  )
  const virtualRows = useSidebarVirtualRows({
    count: matrix.length,
    rowCount,
    scrollerRef,
    estimateSize: (index) =>
      matrix[index]?.kind === 'group' ? SIDEBAR_GROUP_ESTIMATE_PX : SIDEBAR_ROW_ESTIMATE_PX,
    getItemKey: (index) => {
      const entry = matrix[index]
      if (entry === undefined) return `matrix:${index}`
      return entry.kind === 'group' ? `group:${entry.group.id}` : `session:${entry.session.id}`
    },
  })

  // Card W-F (R163, dispatcher decision 2): while a drag is in progress or
  // right after one, the preview group cannot arm or open a card.
  const previewsValue = useMemo<SessionPreviewGroupValue>(
    () => ({
      ...previews,
      enter: (sessionId) => {
        if (drag.suppressesPreview()) return
        previews.enter(sessionId)
      },
      change: (sessionId, open) => {
        if (open && drag.suppressesPreview()) return
        previews.change(sessionId, open)
      },
    }),
    [previews, drag],
  )

  const renderSessionRow = (group: ProjectSessionGroup, session: Session): ReactNode => {
    const status = statusOf(session.id)
    return (
      <SessionRow
        key={session.id}
        session={session}
        active={session.id === activeSessionId}
        tone={STATUS_TONES[status]}
        statusLabel={t(`app.sidebar.status.${status}`)}
        previewProjectName={group.project === null ? null : group.project.name}
        groupId={group.id}
        onSelect={onSelect}
        onPin={onPin}
        onUnpin={onUnpin}
        onArchive={onArchive}
        onRename={onRename}
        onDelete={onDelete}
      />
    )
  }
  const renderGroupSection = (
    group: ProjectSessionGroup,
    expanded: boolean,
    children: ReactNode,
  ): ReactNode => {
    const groupPart = group.id === UNASSIGNED_GROUP_ID ? 'project-group-unassigned' : 'project-group'
    return (
      <section
        key={group.id}
        data-part={groupPart}
        data-project-id={group.id}
        aria-label={group.project === null ? t('app.sidebar.project.unassigned') : group.project.name}
      >
        <ProjectRow
          project={group.project}
          expanded={expanded}
          onToggle={() => collapsed.toggle(group.id)}
          onNewSession={() => onNewSessionInProject(group.project?.id ?? null)}
          onCopyPath={() => group.project !== null && onCopyProjectPath(group.project.id)}
          onRename={() => group.project !== null && onRenameProject(group.project.id)}
          onDelete={() => group.project !== null && onDeleteProject(group.project.id)}
        />
        {children}
      </section>
    )
  }

  // A narrowed local (closures keep the narrowing where a property chain
  // would not).
  const virtualiser = virtualRows.virtualiser

  return (
    <aside
      aria-label={t('app.sidebar.aria')}
      style={{ width }}
      className="relative flex h-full min-w-0 shrink-0 select-none flex-col border-r-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)]"
    >
      {/* R111 header row:「＋ 新建项目」(opens the R113 dialog) +「⋯」
          (折叠所有项目 / 展开所有项目) — both wired, replacing the retired
          disabled 添加智能体 placeholders (R82, superseded). */}
      <div className="flex items-center gap-1 px-2.5 pb-1 pt-2.5">
        <button
          type="button"
          data-part="sidebar-add-project"
          aria-label={t('app.sidebar.project.newProject')}
          title={t('app.sidebar.project.newProject')}
          onClick={onNewProject}
          className="flex min-h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent py-1 px-1.5 text-left text-[length:var(--fs-13)] text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4"
        >
          <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center">
            <NewSessionIcon />
          </span>
          <span className="truncate">{t('app.sidebar.project.newProject')}</span>
        </button>
        <div className="min-w-0 flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-part="sidebar-more"
              aria-label={t('app.sidebar.agents.more')}
              title={t('app.sidebar.agents.more')}
              className={HEAD_BUTTON_CLASS}
            >
              <MoreIcon />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              data-part="sidebar-collapse-all"
              onSelect={() => collapsed.collapseAll(groupIds)}
            >
              {t('app.sidebar.project.collapseAll')}
            </DropdownMenuItem>
            <DropdownMenuItem data-part="sidebar-expand-all" onSelect={() => collapsed.expandAll()}>
              {t('app.sidebar.project.expandAll')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* R164 (card W-E): the search field sits directly under the header row
          and does not scroll away with the list (Cherry keeps its search
          inside the list header area; ours pins above the scroll region). */}
      <SessionSearch query={query} onChange={setQuery} />

      <sessionPreviewGroupContext.Provider value={previewsValue}>
        <SessionDragContext.Provider value={drag}>
          <div
            ref={scrollerRef}
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
            onScrollCapture={previews.reset}
            onPointerDownCapture={previews.reset}
          >
            {groups.length === 0 ? (
              trimmedQuery === '' ? (
                // Card U-A (Cherry `TopicListBody.tsx` empty fallback): centred,
                // py-10, 12px, --text-3.
                <p className={EMPTY_STATE_CLASS}>{t('app.sidebar.project.empty')}</p>
              ) : (
                // R164 (card W-E): zero search matches — the same empty-state
                // layout; the field above keeps its value and focus.
                <p data-part="session-search-empty" className={EMPTY_STATE_CLASS}>
                  {t('app.sidebar.searchEmpty')}
                </p>
              )
            ) : virtualiser !== null ? (
              // Card W-F (R165): the virtualised matrix — the window's rows
              // are absolutely positioned inside a sized block (TanStack's
              // dynamic-measurement recipe); session wrappers keep the legacy
              // pl-2 indent and the gap-1 rhythm rides each wrapper's pb-1.
              <div
                data-part="sidebar-virtual-rows"
                style={{ position: 'relative', height: `${virtualRows.rowsHeightPx}px` }}
              >
                {virtualiser.getVirtualItems().map((virtualRow) => {
                  const entry = matrix[virtualRow.index]
                  if (entry === undefined) return null
                  return (
                    <div
                      key={virtualRow.key}
                      data-index={virtualRow.index}
                      ref={virtualiser.measureElement}
                      className={entry.kind === 'session' ? 'pb-1 pl-2' : 'pb-1'}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${virtualRow.start - virtualRows.scrollMarginPx}px)`,
                      }}
                    >
                      {entry.kind === 'group'
                        ? renderGroupSection(entry.group, entry.expanded, null)
                        : renderSessionRow(entry.group, entry.session)}
                    </div>
                  )
                })}
              </div>
            ) : (
              // The legacy branch: today's exact DOM (≤120 rows, E288).
              <div className="flex flex-col gap-1">
                {groups.map((group) => {
                  const expanded = !collapsed.isCollapsed(group.id)
                  return renderGroupSection(
                    group,
                    expanded,
                    expanded ? (
                      <div className="flex flex-col gap-1 pl-2">
                        {group.sessions.map((session) => renderSessionRow(group, session))}
                      </div>
                    ) : null,
                  )
                })}
              </div>
            )}
          </div>
        </SessionDragContext.Provider>
      </sessionPreviewGroupContext.Provider>

      {/* Resize handle: ported from the upstream Sidebar's right-edge handle
          (pointer events instead of mouse events; see width.ts). */}
      <div
        onPointerDown={startResize}
        aria-label={t('app.sidebar.resize')}
        className="group/handle absolute top-0 right-0 bottom-0 z-10 w-[3px] cursor-col-resize"
      >
        <div className="h-full w-full bg-[color:var(--border)] opacity-0 transition-opacity group-hover/handle:opacity-100" />
      </div>
    </aside>
  )
}
