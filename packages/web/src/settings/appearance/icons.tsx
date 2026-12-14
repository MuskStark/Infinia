/*
 * Stroke icons for the appearance page (card U2, specs/web/SPEC.md R71).
 * Same geometry contract as settings/navIcons.tsx (which owns the sidebar
 * glyphs — this file adds the row glyphs Cherry draws inside the page):
 * 24x24 viewBox, currentColor stroke, fill none, round joins, no text;
 * colors are never set here — the surrounding text color drives the stroke.
 * The caption glyphs (sun / moon / monitor) follow Cherry Studio's lucide
 * set (AGPL-3.0, read-only reference: redrawn in our stroke convention).
 */
import type { ReactNode } from 'react'

function Glyph({ children, size = 16 }: { children: ReactNode; size?: number | undefined }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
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

/** Sun — the 浅色 preview caption. */
export function SunIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.5" />
      <path d="M12 19v2.5" />
      <path d="m4.9 4.9 1.8 1.8" />
      <path d="m17.3 17.3 1.8 1.8" />
      <path d="M2.5 12H5" />
      <path d="M19 12h2.5" />
      <path d="m4.9 19.1 1.8-1.8" />
      <path d="m17.3 6.7 1.8-1.8" />
    </Glyph>
  )
}

/** Moon — the 深色 preview caption. */
export function MoonIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
    </Glyph>
  )
}

/** Monitor — the 系统 preview caption. */
export function MonitorIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <rect x="3" y="4.5" width="18" height="12.5" rx="2" />
      <path d="M9 21h6" />
      <path d="M12 17.5V21" />
    </Glyph>
  )
}

/** Minus — zoom out. */
export function MinusIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M5 12h14" />
    </Glyph>
  )
}

/** Plus — zoom in. */
export function PlusIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Glyph>
  )
}

/** Counter-clockwise arrow — reset (zoom back to 100%). */
export function ResetIcon({ size }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
      <path d="M3 3.5V9h5.5" />
    </Glyph>
  )
}

/** Info circle — hint tooltip trigger, as in Cherry's SettingRowTitleSmall. */
export function InfoIcon({ size = 12 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <circle cx="12" cy="12" r="9.25" />
      <path d="M12 11v5.5" />
      <path d="M12 7.75h.01" />
    </Glyph>
  )
}

/** Chevron down — select trigger affordance. */
export function ChevronDownIcon({ size = 14 }: { size?: number }) {
  return (
    <Glyph size={size}>
      <path d="m6 9 6 6 6-6" />
    </Glyph>
  )
}
