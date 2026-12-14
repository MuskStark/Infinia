/*
 * Rail top row (specs/web R126 ②, card R9.2): the 44px first row of the
 * shell's left column, above the icon rail. Structure and numbers follow
 * Cherry Studio `AppShell.tsx`'s traffic-light spacer and the `Sidebar.tsx`
 * header row (AGPL-3.0, see third_party/port-manifest.json) — the window's
 * first row belongs to the system chrome either way:
 *   - macOS desktop with a leading traffic-light reserve (R122 ①): an
 *     EMPTY drag placeholder (`rail-drag-region`, `-webkit-app-region:
 *     drag`, no content) — nothing may render under the lights, and the
 *     real-machine acceptance is `scripts/check-window-chrome.mjs`
 *     (specs/desktop E21), which exempts `[data-part$="-drag-region"]`.
 *   - Browser, Windows/Linux, macOS native fullscreen: the user avatar
 *     (R126 ②, revising R122 ③'s "avatar in the title band") — the band
 *     renders no avatar on any host any more. R135 (card R10.24): the avatar
 *     is the shared `AccountAvatar` — a link to /settings/profile whose
 *     hover card shows the account state; the marker and the row's structure
 *     are unchanged.
 * The leading reserve itself comes only from `desktop/desktopChrome.ts`
 * (`useDesktopChrome`); no padding is written here by hand.
 */
import type { ReactNode } from 'react'
import { titleBandDragStyle, useDesktopChrome } from '../desktop/desktopChrome.js'
import { AccountAvatar } from './AccountAvatar.js'

export function RailTop(): ReactNode {
  // R122 ①③ via useDesktopChrome: a leading reserve means the lights own
  // the corner (Cherry `showUserInFooter = isMac && !isFullscreen`).
  const { avatarInRailFooter } = useDesktopChrome()

  if (avatarInRailFooter) {
    // R126 ②: the empty drag placeholder keeps the whole 44px row movable
    // under the macOS traffic lights — by design it renders no children.
    return (
      <div
        aria-hidden="true"
        data-part="rail-drag-region"
        className="h-11 w-full shrink-0"
        style={titleBandDragStyle()}
      />
    )
  }

  // R126 ② / R135 (card R10.24): no reserve (browser, Windows/Linux, macOS
  // fullscreen) — the row carries the shared avatar, shaped and toned like
  // every rail entry.
  return (
    <div data-part="rail-top" className="flex h-11 w-full shrink-0 items-center justify-center">
      <AccountAvatar dataPart="rail-top-avatar" />
    </div>
  )
}
