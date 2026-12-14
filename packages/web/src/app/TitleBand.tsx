/*
 * Top title band (specs/web R80; R104, card U12, removed the tab strip;
 * R107, card U15, the band is one continuous strip and the whole desktop
 * band drags; R115, card P3, the「‹ 工作」placeholder became the project
 * switcher; R126 ③, card R9.2, Cherry's rounded-panel frame): a 44px strip
 * RIGHT of the icon rail — no longer a row across the window, and never
 * over the traffic-light corner —
 *   [project slot][flex][search]
 * The band renders NO avatar on any host (R126 ②, revising R105/R122 ③):
 * the icon rail owns the avatar — the rail top row (`rail-top`) on
 * browser/Windows/Linux/macOS fullscreen, the rail bottom group
 * (`rail-avatar`) on a macOS desktop with a leading reserve. The project
 * slot (R115) is the current project's name + chevron: clicking opens a
 * dropdown of all projects (name + directory basename, check on the
 * current one) and picking one creates-or-reuses an empty session in that
 * project (R114). The current project resolves from caches: the open
 * session's project; a legacy session's host-root project (R112); on the
 * home route the settings `projects.lastProjectId` (R9), falling back to
 * the host project. Nothing resolvable — or no Api (bare previews) — keeps
 * the inert「‹ 工作」placeholder, exactly as R80 defined it. A legacy
 * session in the unassigned group shows the 未归属对话 label. The slot
 * renders only where the session list column sits under it (chat routes,
 * wide enough) and tracks the column's live width through the shared
 * store.
 *
 * No color literals: tones come from theme variables mapped in
 * @infinia/v2-ui styles (tokens.css → theme.css).
 *
 * specs/web R126 ③ (card R9.2, Cherry `AppShellTabBar.tsx`): the band sits
 * on the shell's sidebar colour with no bottom border, and its leading pad
 * is `bandLeadingPadPx` — the measured traffic-light reserve (R122 ①)
 * minus the rail width plus the 2px gap, floored at 0 — so the band's
 * first content always starts 2px right of the lights; the browser,
 * Windows/Linux and fullscreen shapes set no inline left padding. The
 * window's top-left corner is the rail top row's empty drag placeholder
 * (R126 ②) — the old `title-band-drag-region` corner block is gone. The
 * project slot keeps the list column's right edge: its width is the column
 * width minus the band's pad. The numbers come only from desktopChrome.ts.
 *
 * R107 (card U15): on any desktop shell the whole band is the window drag
 * region, with `-webkit-app-region: no-drag` on the interactive children
 * (project slot, search); the browser band stays inert. The band carries
 * no internal vertical divider. On a frameless Windows/Linux desktop the
 * trailing edge pads past the self-drawn WindowControls (R26); the browser
 * gets neither inset.
 */
import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@infinia/v2-ui'
import type { Api, ApiError } from '@infinia/v2-client'
import type { Project, Session, SettingsDocument, Workspace } from '@infinia/v2-protocol'

import { openCommandPalette } from '../command/index.js'
import { NARROW_LIST_BAR_QUERY, useMediaQuery } from '../chat/layout/listBar.js'
import { sessionIdFromPath } from '../shortcuts/GlobalShortcuts.js'
import { PROJECTS_QUERY_KEY, directoryBasename } from '../sidebar/projects.js'
import { useOptionalApi } from '../chat/session/api.js'
import { sessionQueryKey, SETTINGS_QUERY_KEY, WORKSPACE_QUERY_KEY } from '../chat/session/queries.js'
import { useNewSessionAction } from '../chat/session/useNewSession.js'
import { RAIL_WIDTH_PX } from '../nav/avatar.js'
import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { sidebarWidthStore } from '../sidebar/width.js'
import {
  bandLeadingPadPx,
  titleBandDragStyle,
  titleBandNoDragStyle,
  useDesktopChrome,
} from '../desktop/desktopChrome.js'

// R126 ③: the band rides the shell's sidebar colour with no bottom border —
// the rounded content panel below carries the surfaces from here on.
const BAR_CLASS = 'relative flex h-[var(--tabbar-h)] shrink-0 items-center'

/* R107 (card U15): the band is ONE continuous strip — no internal dividers.
 * The left cluster carries no border-r: the reference band (chat-01-main.png)
 * has no vertical line between its segments. */
const CLUSTER_CLASS = 'flex h-full shrink-0 items-center'

const WORK_BUTTON_CLASS =
  'flex h-[26px] min-w-0 cursor-default items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text-2)] opacity-60'

const PROJECT_SLOT_CLASS =
  'flex h-[26px] min-w-0 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const EDGE_BUTTON_CLASS =
  'flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4'

/* Stroke glyphs drawn for this project like the nav rail's icons.tsx (web
 * deps carry no icon package by design): 24x24 viewBox, currentColor stroke,
 * colors inherited from the button's text color. */
function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Left chevron — the「‹ 工作」placeholder fallback (R115 fallback state). */
function ChevronLeftIcon() {
  return (
    <Glyph>
      <path d="m14 6-6 6 6 6" />
    </Glyph>
  )
}

/** Down chevron — the R115 project-slot dropdown affordance. */
function ChevronDownIcon() {
  return (
    <Glyph>
      <path d="m7 10 5 5 5-5" />
    </Glyph>
  )
}

/** The current-project check mark inside the R115 dropdown. */
function CheckIcon() {
  return (
    <Glyph>
      <path d="m5 12 4.5 4.5L19 7" />
    </Glyph>
  )
}

function SearchIcon() {
  return (
    <Glyph>
      <circle cx="11" cy="11" r="6.25" />
      <path d="m15.8 15.8 3.7 3.7" />
    </Glyph>
  )
}

/** R115 slot states: the inert placeholder, the unassigned label, or a project dropdown. */
type ProjectSlotState =
  | { kind: 'placeholder' }
  | { kind: 'unassigned' }
  | { kind: 'project'; project: Project }

function projectById(projects: Project[], id: string | null): Project | undefined {
  return id === null ? undefined : projects.find((project) => project.id === id)
}

function hostProjectOf(projects: Project[], hostRootPath: string | null): Project | undefined {
  return hostRootPath === null ? undefined : projects.find((project) => project.directory === hostRootPath)
}

export function TitleBand() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // R126 ②: the band renders no avatar on any host — the icon rail owns it
  // (rail top row, or the bottom group's rail-avatar behind a leading
  // reserve). R115 (render condition from R106/R80): the project slot
  // renders exactly where the session list column sits — chat routes with a
  // viewport wide enough. Its width tracks the column through the shared
  // store, narrowed by the band's leading pad so its right edge stays on
  // the column's right edge (R126 ③).
  const narrow = useMediaQuery(NARROW_LIST_BAR_QUERY)
  const isChatRoute = pathname === '/' || pathname.startsWith('/sessions/')
  const workSlotWidth = useSyncExternalStore(
    (listener) => sidebarWidthStore.subscribe(listener),
    sidebarWidthStore.getWidth,
  )
  const showWorkSlot = isChatRoute && !narrow

  // R115: without an Api (bare previews) the inert placeholder renders and
  // the api-gated child never mounts — its hooks (queries, the new-session
  // action's toast) require the provider stack.
  const api = useOptionalApi()
  const openSessionId = sessionIdFromPath(pathname)

  // R107 (card U15): on a desktop shell the WHOLE band drags the frameless
  // window while the interactive children (project slot, search) opt out
  // with no-drag. Double click on the empty band area maximizes/restores
  // through the existing `platform:windowControl` channel; the plain
  // browser gets neither style nor handler.
  const { desktop, tabStripInsets, leadingPx } = useDesktopChrome()
  // R126 ③ (E242): the band starts right of the rail, so its left pad is
  // the reserve minus the rail plus the 2px gap; the browser, Windows/Linux
  // and fullscreen shapes pad nothing inline.
  const leadingPad = bandLeadingPadPx(leadingPx, RAIL_WIDTH_PX)
  // R126 ③: the slot keeps the column's right edge — column width minus
  // the band's pad (0 in the shapes without a reserve).
  const slotWidth = Math.max(0, workSlotWidth - leadingPad)
  const platform = useOptionalPlatform()
  const onBandDoubleClick = (event: ReactMouseEvent<HTMLElement>): void => {
    // Only the empty band surface toggles the window state — never a button
    // double click, and the placeholder slot swallows events in real
    // browsers anyway.
    if (event.target instanceof Element && event.target.closest('button') !== null) return
    platform.windowControls().maximize()
  }

  return (
    <header
      data-part="title-band"
      data-testid="title-band"
      className={BAR_CLASS}
      onDoubleClick={desktop ? onBandDoubleClick : undefined}
      style={{
        ...(desktop ? titleBandDragStyle() : null),
        paddingLeft: leadingPad > 0 ? `${leadingPad}px` : undefined,
        paddingRight: tabStripInsets.trailing ?? undefined,
      }}
    >
      {/* R115/R126 left cluster: the project slot above the session list —
          the avatar is the rail's (R126 ②), never the band's. */}
      <div className={CLUSTER_CLASS}>
        {showWorkSlot ? (
          api === null ? (
            <ProjectSlot
              state={{ kind: 'placeholder' }}
              projects={[]}
              width={slotWidth}
              desktop={desktop}
              onPick={() => {}}
            />
          ) : (
            <ApiProjectSlot
              api={api}
              openSessionId={openSessionId}
              width={slotWidth}
              desktop={desktop}
            />
          )
        ) : null}
      </div>
      {/* R104: the middle of the band stays empty — no tab chips, no「＋」.
          Search opens the command palette (F1.5); pinned to the band's right
          end, ahead of the (fixed) window controls. */}
      <div className="flex h-full min-w-0 flex-1 items-center justify-end pr-1">
        <button
          aria-label={t('app.band.search')}
          className={EDGE_BUTTON_CLASS}
          onClick={openCommandPalette}
          // R107: stays clickable inside the band's drag region (undefined in
          // the plain browser).
          style={desktop ? titleBandNoDragStyle() : undefined}
          title={t('app.band.search')}
          type="button"
        >
          <SearchIcon />
        </button>
      </div>
    </header>
  )
}

/**
 * The R115 slot with the provider stack present (card P3): resolves the
 * current project from the shared caches and mounts the R114 action for the
 * dropdown picks. Mounted only under an ApiProvider — bare previews render
 * the inert placeholder instead.
 */
function ApiProjectSlot({
  api,
  openSessionId,
  width,
  desktop,
}: {
  api: Api
  openSessionId: string | null
  width: number
  desktop: boolean
}): ReactNode {
  const sessionDetail = useQuery<Session, ApiError>({
    queryKey: sessionQueryKey(openSessionId ?? ''),
    queryFn: ({ signal }) => api.sessions.getSession(openSessionId ?? '', { signal }),
    enabled: openSessionId !== null,
  })
  const projectsQuery = useQuery<{ items: Project[] }, ApiError>({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => api.projects.listProjects({ signal }),
  })
  const workspaceQuery = useQuery<Workspace, ApiError>({
    queryKey: WORKSPACE_QUERY_KEY,
    queryFn: ({ signal }) => api.workspace.getWorkspace({}, { signal }),
  })
  const lastProjectQuery = useQuery<SettingsDocument, ApiError, string | null>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => api.settings.getSettings({ signal }),
    select: (document) => document.projects.lastProjectId,
  })

  const projects = projectsQuery.data?.items ?? []
  const hostRootPath = workspaceQuery.data?.rootPath ?? null
  const openSession = openSessionId === null ? null : (sessionDetail.data ?? null)
  const runNewSession = useNewSessionAction(openSessionId)

  let slotState: ProjectSlotState = { kind: 'placeholder' }
  if (openSession !== null) {
    if (openSession.projectId !== null) {
      const project = projectById(projects, openSession.projectId)
      if (project !== undefined) slotState = { kind: 'project', project }
    } else {
      const host = hostProjectOf(projects, hostRootPath)
      slotState = host === undefined ? { kind: 'unassigned' } : { kind: 'project', project: host }
    }
  } else {
    const last = projectById(projects, lastProjectQuery.data ?? null)
    const host = last ?? hostProjectOf(projects, hostRootPath)
    if (host !== undefined) slotState = { kind: 'project', project: host }
  }

  return <ProjectSlot state={slotState} projects={projects} width={width} desktop={desktop} onPick={runNewSession} />
}

function ProjectSlot({
  state,
  projects,
  width,
  desktop,
  onPick,
}: {
  state: ProjectSlotState
  projects: Project[]
  width: number
  desktop: boolean
  /** R114: create-or-reuse inside the picked project (explicit projectId). */
  onPick: (projectIdOverride?: string) => void
}): ReactNode {
  const { t } = useTranslation()

  if (state.kind === 'placeholder') {
    // R115 fallback: the inert「‹ 工作」placeholder (bare previews, or
    // nothing resolvable — projects loading, no project anywhere).
    return (
      <button
        type="button"
        data-part="work-slot"
        aria-label={t('app.nav.work')}
        title={t('app.nav.work')}
        disabled
        style={{ width }}
        className={WORK_BUTTON_CLASS}
      >
        <span aria-hidden="true" className="[&_svg]:h-3.5 [&_svg]:w-3.5">
          <ChevronLeftIcon />
        </span>
        <span className="truncate">{t('app.nav.work')}</span>
      </button>
    )
  }

  const label = state.kind === 'unassigned' ? t('app.sidebar.project.unassigned') : state.project.name
  const title = state.kind === 'unassigned' ? label : state.project.directory
  const currentId = state.kind === 'project' ? state.project.id : null
  const slotStyle: CSSProperties = { width, ...(desktop ? titleBandNoDragStyle() : null) }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-part="work-slot"
          aria-label={label}
          title={title}
          style={slotStyle}
          className={PROJECT_SLOT_CLASS}
        >
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <span aria-hidden="true" className="flex-none [&_svg]:h-3.5 [&_svg]:w-3.5">
            <ChevronDownIcon />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" data-testid="band-project-menu">
        <DropdownMenuProjectItems projects={projects} onPick={onPick} currentId={currentId} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The R115 dropdown rows: name + directory basename, check on the current. */
function DropdownMenuProjectItems({
  projects,
  currentId,
  onPick,
}: {
  projects: Project[]
  currentId: string | null
  onPick: (projectIdOverride?: string) => void
}): ReactNode {
  return (
    <>
      {projects.map((project) => {
        const current = project.id === currentId
        return (
          <DropdownMenuItem
            key={project.id}
            data-part="band-project-item"
            data-project-id={project.id}
            title={project.directory}
            onSelect={() => onPick(project.id)}
          >
            <span className="min-w-0 flex-1 truncate">{project.name}</span>
            <span className="flex-none text-[color:var(--text-3)]">{directoryBasename(project.directory)}</span>
            {current ? (
              <span aria-hidden="true" className="flex-none [&_svg]:h-3.5 [&_svg]:w-3.5 text-[color:var(--text-2)]">
                <CheckIcon />
              </span>
            ) : null}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}
