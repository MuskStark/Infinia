// Settings window shell (card U5, specs/web/SPEC.md R100; Cherry Studio's
// settings sub-window, windows/subWindow/SubWindowAppShell.tsx — AGPL-3.0
// read-only reference, structure only): Settings is its OWN window, not a
// main-window page. While a /settings/* route is active this layout mounts
// instead of AppShell — no title band, no icon rail — and the settings page
// (title bar + nav column + content) fills the window; 返回 hands the window
// back to the main shell (R104, card U12, removed the tab model the old
// comment described here).
//
// The hosts both windows share stay mounted here: the global shortcuts, the
// command palette (workspace-file item included) and the navigation guard —
// the shared useShellBoot runs the one-shot §9.4 launch decision no matter
// which window mounted first.
//
// R110 (card U18, user defect: the whole settings page scrolled as one —
// title bar and nav column scrolled away with the content): the window is
// exactly the viewport height and nothing on the page ever grows past it —
// the `.app-vh` height + `overflow-hidden` pin the shell (NOT min-h-screen,
// which lets the document grow and scroll) and the title bar and nav column
// keep their rows. R128 ② (card R9.4) moved the scrolling into each
// section's content column (`settings-column`); `settings-detail` is now a
// plain layout box. R126 ⑤: the shell shows the sidebar ground and the
// rounded content panel floats over it (see SettingsPage).
// Card U19 (R119): plain `h-dvh` resolved unzoomed under the browser
// CSS-zoom fallback (the U18 known limitation — whole-window scroll at
// non-default zoom); `.app-vh` divides by `--app-zoom` so the shell is
// exactly one viewport at any zoom. On the desktop shell the zoom is the
// window zoom factor, `--app-zoom` stays 1 and `.app-vh` is plain 100dvh.
import { Outlet } from '@tanstack/react-router'

import { CommandPalette } from '../command/index.js'
import { NavigationGuard } from '../guard/index.js'
import { GlobalShortcuts } from '../shortcuts/index.js'
import { useOpenWorkspaceFile, useShellBoot } from './shell.js'

export function SettingsWindowShell() {
  useShellBoot()
  const onOpenWorkspaceFile = useOpenWorkspaceFile()

  return (
    <div className="app-shell app-vh flex flex-col overflow-hidden bg-[color:var(--sidebar)] text-foreground">
      <GlobalShortcuts />
      <Outlet />
      <CommandPalette onOpenWorkspaceFile={onOpenWorkspaceFile} />
      <NavigationGuard />
    </div>
  )
}
