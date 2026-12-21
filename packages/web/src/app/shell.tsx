// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: only the two-column frame is
// taken from the upstream `AppShell.tsx` — the left column (rail top row +
// icon rail) and the right column (title band + inset area + rounded
// content panel) with its numbers; none of the upstream tab logic (this
// app has no tabs, specs/web R104), no tab bar and no workspace plumbing.
//
// Application shell (F0.7 skeleton + F1.1; card U5 split the windows; card
// U12 / specs/web R104 removed the tab strip; R126 ①②③④, card R9.2, the
// Cherry-style rounded-panel frame): a horizontal shell on the sidebar
// colour. Left column (`shell-left`): the rail top row (RailTop — the
// system traffic lights' 44px row, R126 ②) above the icon nav rail, which
// runs to the window's bottom edge with no border or background of its
// own. Right column (`shell-right`): the title band (44px, same sidebar
// colour, no bottom border) above the inset area (`shell-inset`, right +
// bottom 6px) wrapping the content panel (`shell-panel` — rounded 12px,
// 0.5px hairline, clipped), inside which every route renders (R126 ④).
// The settings window lives outside this shell (settingsWindow.tsx): while
// a /settings/* route is active, neither the title band nor the rail
// renders. The workflow builder is immersive too (specs/ui-workflow R41):
// no rail, no title band — its own toolbar is the window's first row.
//
// F1.5/F1.7 mounts here too — inside the router context, where the palette
// (useNavigate + useApi) and the guard (useBlocker + useDialog, hosted by
// AppProviders above) can resolve their seams. The palette's workspace-file
// item routes through the preview store + panel flag (F2.7): navigate to the
// new-session page, open the workspace panel around the file preview —
// ChatPage picks the path up from the store (mounted page included).
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

import { CommandPalette } from '../command/index.js'
import { NavigationGuard } from '../guard/index.js'
import { WindowControls } from '../desktop/WindowControls.js'
import { usePreviewStore } from '../chat/layout/previewStore.js'
import { workspacePanelStore } from '../chat/layout/workspacePanel.js'
import { useOptionalApi } from '../chat/session/api.js'
import { NavRail } from '../nav/NavRail.js'
import { rememberReturnPath } from './returnPath.js'
import { rememberLastSessionPath } from './lastSessionPath.js'
import {
  armLaunchGate,
  finishLaunchDecision,
  launchGateBootPath,
  openLaunchGate,
  openLaunchGateOnceDecided,
} from './launchGate.js'
import { RailTop } from '../nav/RailTop.js'
import { parseClientPreferences } from '../settings/clientSettings.js'
import { syncChatPrefsFromClient } from '../state/chatPrefs.js'
import { GlobalShortcuts } from '../shortcuts/index.js'
import { TitleBand } from './TitleBand.js'

// §9.4 遗留: the launch behaviour decision runs once per page load — the
// flag lives at module level (the shells remount per route, not per boot).
let launchNavigationDone = false

/** Test isolation: re-arms the one-shot launch navigation. */
export function resetLaunchNavigation(): void {
  launchNavigationDone = false
}

/** True on the workflow builder: the immersive route renders without the rail and the title band (ui-workflow R41). */
export function isImmersiveRoute(pathname: string): boolean {
  return /^\/workflows\/[^/]+\/builder$/.test(pathname)
}

/**
 * Boot wiring shared by both windows (card U5): the §9.4 launch-behaviour
 * decision runs exactly once no matter which window mounted first, and only
 * acts on the fixed root landing `/` — the main window's own starting point.
 * A deep link (`/sessions/:id` on reload, the settings window's
 * `/settings/…`) is always honored untouched. 'home' stays on `/` (the
 * new-session page); the default 'reopen' opens the last session path
 * (R142, persisted by the shell below). A failing settings read is silent.
 */
export function useShellBoot(): void {
  const navigate = useNavigate()
  const api = useOptionalApi()
  const { pathname } = useRouterState({ select: (state) => state.location })

  useEffect(() => {
    // One decision per page load — a deep-link landing consumes it too (a
    // later in-app navigation to `/` must not replay the launch decision).
    if (launchNavigationDone) return
    launchNavigationDone = true
    if (api === null) return
    // R142: on the root landing the home bootstrap must wait for this
    // decision (launchGate.ts) or it would mint an empty session before the
    // 'reopen' navigation lands.
    const rootLanding = pathname === '/'
    if (rootLanding) armLaunchGate()
    api.settings
      .getSettings()
      .then((document) => {
        const prefs = parseClientPreferences(document.client)
        // R151 ① (card U21): the chat-preference family takes the fetched
        // client group as its cross-launch truth, once per page load.
        syncChatPrefsFromClient(document.client)
        if (prefs.launchBehavior === 'home') {
          openLaunchGate()
          void navigate({ to: '/' })
          return
        }
        if (!rootLanding) return
        const last = launchGateBootPath()
        if (last === null) {
          openLaunchGate()
          return
        }
        // R142: reopen. The gate stays closed for this page load — the home
        // bootstrap must never mint an empty topic next to the reopened
        // session (it only runs on the next load, when the gate is fresh).
        void navigate({ href: last })
        finishLaunchDecision()
      })
      .catch(() => {
        openLaunchGate()
      })
  }, [api, navigate, pathname])
}

/** The workspace-file palette item's landing (F2.7), shared by both windows. */
export function useOpenWorkspaceFile(): (path: string) => void {
  const navigate = useNavigate()
  return (path: string): void => {
    usePreviewStore.getState().setPreviewPath(path)
    workspacePanelStore.setOpen(true)
    void navigate({ to: '/' })
  }
}

export function AppShell() {
  useShellBoot()
  const onOpenWorkspaceFile = useOpenWorkspaceFile()
  // R104 (返回 from the settings): the settings route replaces this shell in
  // the same window, so the page the user was on is recorded as it renders;
  // the settings title bar sends 返回 there.
  const { pathname, searchStr } = useRouterState({ select: (state) => state.location })
  useEffect(() => {
    // R142: after a 'reopen' launch the home page was held off for the
    // landing only — coming back to `/` now lets it bootstrap.
    if (pathname === '/') openLaunchGateOnceDecided()
    rememberReturnPath(`${pathname}${searchStr ?? ''}`)
    // R142: the launch-behaviour 'reopen' target — the last session route the
    // main shell had open (cleared whenever the shell is not on one).
    rememberLastSessionPath(pathname, searchStr)
  }, [pathname, searchStr])

  if (isImmersiveRoute(pathname)) {
    // ui-workflow R41: the canvas fills the window; the builder's toolbar is
    // the first row and takes its own corner insets. The palette and the
    // guard stay, so ⌘K and the unsaved-changes prompt still work.
    return (
      <div data-part="app-immersive" className="app-shell app-vh relative overflow-hidden bg-[color:var(--bg)] text-foreground">
        <GlobalShortcuts />
        <WindowControls />
        <Outlet />
        <CommandPalette onOpenWorkspaceFile={onOpenWorkspaceFile} />
        <NavigationGuard />
      </div>
    )
  }

  return (
    // Card U19 (specs/web R118): one viewport-high, clipped application
    // shell — `app-vh` derives the height from the zoom-compensated viewport
    // (R119), `overflow-hidden` keeps the document from ever scrolling, and
    // every route owns an internal scroll container. R126 ① (card R9.2,
    // Cherry `AppShell.tsx`): the shell is HORIZONTAL on the sidebar colour,
    // split into exactly two columns — the rail column and the banded
    // content column.
    <div className="app-shell app-vh flex overflow-hidden bg-[color:var(--sidebar)] text-foreground">
      <GlobalShortcuts />
      {/* F7.2: frameless Windows/Linux desktops get the self-drawn window
          controls, fixed to the window's top-right corner; macOS and the
          browser render nothing here. */}
      <WindowControls />
      {/* R126 ①: left column = rail top row (R126 ②) + icon rail. */}
      <div data-part="shell-left" className="flex h-full min-h-0 shrink-0 flex-col">
        <RailTop />
        <NavRail />
      </div>
      {/* R126 ①③④: right column = title band + inset area + the rounded
          content panel the routes render in. */}
      <div data-part="shell-right" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <TitleBand />
        <div
          data-part="shell-inset"
          className="flex min-h-0 min-w-0 flex-1 flex-col pr-[var(--shell-inset)] pb-[var(--shell-inset)]"
        >
          <main
            data-part="shell-panel"
            className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[12px] border-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)]"
          >
            <Outlet />
          </main>
        </div>
      </div>
      {/* No onNewSession yet: the default is navigation only. */}
      <CommandPalette onOpenWorkspaceFile={onOpenWorkspaceFile} />
      <NavigationGuard />
    </div>
  )
}
