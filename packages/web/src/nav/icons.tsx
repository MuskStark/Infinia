/*
 * Stroke icons for the navigation rail, drawn for this project. The upstream
 * surface reachable from @infinia/v2-ui has no icon components (its registry
 * icons are provider marks with unverified licences), so the rail ships its
 * own minimal glyphs. Geometry conventions follow the ui-v1 mockup (archived outside the repository):
 * 24x24 viewBox, currentColor stroke, fill none, round joins, no text.
 * Card U-A (Cherry's lucide glyphs, e.g. `Sidebar.tsx`'s settings icon):
 * stroke width 1.6 — the 18px rail rendering is set by the rail's item shape.
 * Colors are never set here — the rail's text color drives the stroke.
 * (Card U13 / specs/web R105 dropped the translate/paintings/extensions
 * glyphs with their rail entries and added the reserved Agent glyph.)
 */
import type { ComponentType, ReactNode } from 'react'
import type { NavIconName } from './items.js'

function NavIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Speech bubble (design shows a round bubble with a bottom-left tail). */
function SessionsIcon() {
  return (
    <NavIcon>
      <path d="M20 10.5c0 3.6-3.6 6.5-8 6.5-.9 0-1.7-.1-2.5-.3l-4 2.8.9-3.1C4.9 15.1 4 12.9 4 10.5 4 6.9 7.6 4 12 4s8 2.9 8 6.5Z" />
    </NavIcon>
  )
}

/** Robot head with antenna — the reserved Agent entry (card U13, R105). */
function AgentsIcon() {
  return (
    <NavIcon>
      <rect x="5" y="8.5" width="14" height="10.5" rx="2.5" />
      <path d="M12 5.5v3" />
      <circle cx="12" cy="4.25" r="1.25" />
      <circle cx="9.25" cy="13" r="1" fill="currentColor" stroke="none" />
      <circle cx="14.75" cy="13" r="1" fill="currentColor" stroke="none" />
      <path d="M9.75 16.5h4.5" />
    </NavIcon>
  )
}

/** Three connected nodes — a workflow graph. */
function WorkflowsIcon() {
  return (
    <NavIcon>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="18" cy="7.5" r="2.4" />
      <circle cx="10" cy="18" r="2.4" />
      <path d="M8.3 6.3l7.4.9M6.8 8.3l2.4 7.4M11.5 16.1l5.1-6.7" />
    </NavIcon>
  )
}

/** Clock face — the schedules page glyph (kept for the nav item table's
 *  /schedules entry even though the item no longer renders in the rail). */
function SchedulesIcon() {
  return (
    <NavIcon>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.5V12l3.2 1.9" />
    </NavIcon>
  )
}

/** Shopping bag. */
function StoreIcon() {
  return (
    <NavIcon>
      <path d="M6.5 8.5h11l-.9 10.2a2 2 0 0 1-2 1.8H9.4a2 2 0 0 1-2-1.8L6.5 8.5Z" />
      <path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" />
    </NavIcon>
  )
}

/** Four rounded tiles — the tools page glyph (card U21, specs/web R124). */
function ToolsIcon() {
  return (
    <NavIcon>
      <rect x="4.25" y="4.25" width="6.5" height="6.5" rx="1.75" />
      <rect x="13.25" y="4.25" width="6.5" height="6.5" rx="1.75" />
      <rect x="4.25" y="13.25" width="6.5" height="6.5" rx="1.75" />
      <rect x="13.25" y="13.25" width="6.5" height="6.5" rx="1.75" />
    </NavIcon>
  )
}

/** Question mark in a circle. */
function HelpIcon() {
  return (
    <NavIcon>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M9.4 9.3a2.6 2.6 0 1 1 3.8 2.3c-.8.4-1.2 1-1.2 1.9v.2" />
      <path d="M12 17v.01" />
    </NavIcon>
  )
}

/** Two horizontal sliders — the settings glyph. */
function SettingsIcon() {
  return (
    <NavIcon>
      <path d="M4 7.5h7.7M16.3 7.5H20" />
      <circle cx="14" cy="7.5" r="2.3" />
      <path d="M4 16.5h3.7M12.3 16.5H20" />
      <circle cx="10" cy="16.5" r="2.3" />
    </NavIcon>
  )
}

/** Sun — the quick theme toggle's glyph while dark is active. */
function SunIcon() {
  return (
    <NavIcon>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </NavIcon>
  )
}

/** Moon — the quick theme toggle's glyph while light is active. */
function MoonIcon() {
  return (
    <NavIcon>
      <path d="M20 13.5A8 8 0 0 1 10.5 4a8 8 0 1 0 9.5 9.5Z" />
    </NavIcon>
  )
}

export const NAV_ICONS: Record<NavIconName, ComponentType> = {
  sessions: SessionsIcon,
  workflows: WorkflowsIcon,
  agents: AgentsIcon,
  schedules: SchedulesIcon,
  store: StoreIcon,
  tools: ToolsIcon,
  help: HelpIcon,
  settings: SettingsIcon,
  sun: SunIcon,
  moon: MoonIcon,
}
