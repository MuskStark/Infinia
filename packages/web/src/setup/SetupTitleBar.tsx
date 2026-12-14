/*
 * First-run title bar (specs/web/SPEC.md R137): the wizard's first row. On a
 * macOS desktop the leading edge pads past the traffic lights with the
 * inset `useDesktopChrome()` measures and keeps an inert drag block over the
 * empty corner (R26, like the settings title bar); the frameless
 * Windows/Linux shell renders the shared window keys at the right edge; the
 * plain browser gets an empty row.
 */
import type { ReactNode } from 'react'

import { WindowControls } from '../desktop/WindowControls.js'
import { tabStripDragStyle, useDesktopChrome } from '../desktop/desktopChrome.js'

export function SetupTitleBar(): ReactNode {
  const { desktop, tabStripInsets } = useDesktopChrome()
  const leadingInset = tabStripInsets.leading
  return (
    <header
      data-part="setup-titlebar"
      className="relative flex h-[var(--tabbar-h)] w-full shrink-0 items-center justify-between pr-0.5"
      style={{
        paddingLeft: leadingInset ?? undefined,
        paddingRight: tabStripInsets.trailing ?? undefined,
      }}
    >
      {leadingInset !== null && (
        <div
          aria-hidden="true"
          data-part="setup-titlebar-drag-region"
          className="pointer-events-none absolute left-0 top-0 h-full"
          style={tabStripDragStyle(leadingInset)}
        />
      )}
      {desktop ? <WindowControls /> : null}
    </header>
  )
}
