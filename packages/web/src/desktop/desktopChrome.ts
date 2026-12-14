// F7.2 titlebar adaptation inputs: which desktop chrome the host needs. The
// desktop capability comes from the Platform port; the OS split (macOS
// traffic lights vs Windows/Linux frameless) has no IPC channel in the
// contract (S-20「接口」), so it derives from the renderer's user agent —
// inside the desktop shell that is the host's own webview UA.
//
// specs/web R122 (card R7.1, revising R26): on macOS the leading reserve is
// MEASURED — `navigator.windowControlsOverlay.getTitlebarAreaRect()` via
// `useMacWindowControls` (Cherry's AppShellTabBar port), falling back to the
// `env(titlebar-area-x, 80px)` CSS reserve when the host has no overlay API,
// and dropping the reserve while macOS native fullscreen hides the lights.
// specs/web R126 ③ (card R9.2) moved the band right of the icon rail: the
// band's leading pad is `bandLeadingPadPx` (reserve − rail + 2px gap), and
// the window's top-left corner is the rail top row's empty drag placeholder
// (`titleBandDragStyle`, R126 ②).
// Every number still comes only from this module.
import type { CSSProperties } from 'react'

import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import {
  useMacWindowControls,
  type MacControlsGeometry,
} from './macWindowControls.js'

/** True for the macOS/mac-like renderer user agents. */
export function isMacLikeUserAgent(userAgent: string): boolean {
  return userAgent.includes('Mac')
}

/**
 * Titlebar corner reserves behind the title-band insets (specs/web R26/R122,
 * S-20 R22/R23): 80 px is the traffic-light reserve the desktop spec pins
 * (the floor of the measured width), 132 px is the self-drawn WindowControls
 * strip (three 44 px buttons).
 */
export const TRAFFIC_LIGHT_RESERVE_PX = 80
export const WINDOW_CONTROLS_WIDTH_PX = 132

/** Leading/trailing CSS lengths the top title band must reserve (null = none). */
export interface TabStripInsets {
  leading: string | null
  trailing: string | null
}

export interface ChromeFacts {
  desktop: boolean
  macLike: boolean
  /** The live macOS window-controls geometry; `unsupported` off macOS. */
  macControls: MacControlsGeometry
}

/** R122 ①: the leading reserve as a CSS length; null = none. */
export function leadingReserveOf(chrome: ChromeFacts): string | null {
  if (!chrome.desktop || !chrome.macLike) return null
  if (chrome.macControls.kind === 'unsupported') {
    return `env(titlebar-area-x, ${TRAFFIC_LIGHT_RESERVE_PX}px)`
  }
  if (chrome.macControls.kind === 'hidden') return null
  return `${Math.max(chrome.macControls.width, TRAFFIC_LIGHT_RESERVE_PX)}px`
}

/** The same reserve as a whole number of px (the `env()` fallback counts as the 80 px minimum). */
export function leadingReservePxOf(macControls: MacControlsGeometry): number | null {
  if (macControls.kind === 'unsupported') return TRAFFIC_LIGHT_RESERVE_PX
  if (macControls.kind === 'hidden') return null
  return Math.max(macControls.width, TRAFFIC_LIGHT_RESERVE_PX)
}

/**
 * The corner-inset decision per host (specs/web R122 ①, revising R26). macOS
 * clears the measured traffic-light area (the env() fallback keeps the
 * spec's 80 px reserve on hosts without the overlay API; native fullscreen
 * drops the reserve); Windows/Linux clears the self-drawn controls; the
 * browser has neither corner. The env() fallback shape follows Cherry
 * Studio's AppShellTabBar (AGPL-3.0 port, see macWindowControls.ts; only the
 * structure — the numbers are this repo's S-20 R22 reserve).
 */
export function tabStripInsetsOf(chrome: ChromeFacts): TabStripInsets {
  if (!chrome.desktop) return { leading: null, trailing: null }
  if (chrome.macLike) return { leading: leadingReserveOf(chrome), trailing: null }
  return { leading: null, trailing: `${WINDOW_CONTROLS_WIDTH_PX}px` }
}

/**
 * R126 ③ (card R9.2): the title band sits RIGHT of the icon rail (Cherry's
 * `AppShellTabBar.tsx` `max(0px, calc(controls − sidebar + 2px))`), so its
 * leading pad is the traffic-light reserve minus what the rail already
 * clears, with a 2px gap before the band's first content — floored at 0,
 * and 0 with no reserve at all. The rail width comes from the caller
 * (`nav/avatar.ts`'s RAIL_WIDTH_PX) so this module stays free of nav
 * imports.
 */
export const BAND_LEADING_GAP_PX = 2

export function bandLeadingPadPx(leadingPx: number | null, railWidthPx: number): number {
  if (leadingPx === null) return 0
  return Math.max(0, leadingPx - railWidthPx + BAND_LEADING_GAP_PX)
}

/**
 * Inline style for a drag block that tracks a leading inset (specs/web
 * R26-era corner block; R126 ② rail top placeholder): the width tracks the
 * leading inset and `-webkit-app-region: drag` keeps the region movable —
 * Cherry Studio's AppShell overlay structure (AGPL-3.0 read-only reference;
 * only the structure). The style is built here (not inline in the band
 * components) because jsdom cannot serialize the app-region property, so
 * the contract is unit-locked on this shared builder.
 */
export function tabStripDragStyle(leading: string): CSSProperties {
  return { width: leading, WebkitAppRegion: 'drag' } as CSSProperties
}

/**
 * Inline styles for the whole-band drag contract (specs/web R107, card U15):
 * on a desktop shell the entire title band drags the frameless window — the
 * R26 corner block above is no longer the only drag region — and the band's
 * interactive children (avatar button, search button) opt out so their
 * clicks keep working. The styles are built here (not inline in the band)
 * for the same jsdom reason as `tabStripDragStyle`: the app-region property
 * survives only through this module's unit-locked builders.
 */
export function titleBandDragStyle(): CSSProperties {
  return { WebkitAppRegion: 'drag' } as CSSProperties
}

export function titleBandNoDragStyle(): CSSProperties {
  return { WebkitAppRegion: 'no-drag' } as CSSProperties
}

export interface DesktopChrome {
  /** The host reports the desktop capability (capabilities().desktop). */
  desktop: boolean
  /** desktop && macOS-like: the system traffic lights own the title bar. */
  macLike: boolean
  /** The measured macOS controls geometry (`unsupported` off macOS, R122 ①). */
  macControls: MacControlsGeometry
  /** Corner insets for the top title band (specs/web R122 ①). */
  tabStripInsets: TabStripInsets
  /** The leading reserve in whole px, or null when nothing leads (R122 ②). */
  leadingPx: number | null
  /**
   * R122 ③ (Cherry `showUserInFooter = isMac && !isFullscreen`): with a
   * leading reserve the top-left corner belongs to the traffic lights and
   * the user avatar moves to the rail's bottom group.
   */
  avatarInRailFooter: boolean
}

/**
 * Reads the desktop chrome decision for the current host. Resolution mirrors
 * PlatformProvider (context first, registry default second) so bare shells
 * without the provider stack degrade to the browser platform instead of
 * throwing — the chrome simply stays out of the tree, like the bell gate.
 */
export function useDesktopChrome(): DesktopChrome {
  const desktop = useOptionalPlatform().capabilities().desktop
  const macLike = desktop && isMacLikeUserAgent(window.navigator.userAgent)
  const macControls = useMacWindowControls(macLike)
  const facts: ChromeFacts = { desktop, macLike, macControls }
  const leadingPx = desktop && macLike ? leadingReservePxOf(macControls) : null
  return {
    desktop,
    macLike,
    macControls,
    tabStripInsets: tabStripInsetsOf(facts),
    leadingPx,
    // R122 ③ (Cherry `showUserInFooter = isMac && !isFullscreen`): with a
    // leading reserve the top-left corner belongs to the traffic lights.
    avatarInRailFooter: leadingPx !== null,
  }
}
