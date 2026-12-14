/*
 * Stroke icons for the chat page header (card F2.1; card U4 added the
 * Cherry top-bar glyphs; card U14 / R106 dropped the list-bar collapse
 * glyphs). Geometry conventions follow the nav rail's icons: 24x24 viewBox,
 * currentColor stroke, fill none, round joins, no text; colors are never
 * set here.
 */
import type { ReactNode } from 'react'

function HeaderGlyph({ children, strokeWidth = 1.75 }: { children: ReactNode; strokeWidth?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Folder outline — the bound-workspace entry (R83). */
export function FolderIcon() {
  return (
    <HeaderGlyph>
      <path d="M3.5 7.5c0-1.1.9-2 2-2h4l2 2.5h7c1.1 0 2 .9 2 2v8c0 1.1-.9 2-2 2h-13c-1.1 0-2-.9-2-2v-10.5Z" />
    </HeaderGlyph>
  )
}

/**
 * Circle with a slash — the unbound-workspace entry (R83); also the shape
 * Cherry uses for its 不使用工作目录 placeholder.
 */
export function CircleSlashIcon() {
  return (
    <HeaderGlyph>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M6.3 6.3l11.4 11.4" />
    </HeaderGlyph>
  )
}

/** Sparkle cluster — the model entry (Cherry's ModelControl glyph, R83). */
export function SparklesIcon() {
  return (
    <HeaderGlyph>
      <path d="M12 4.5l1.3 3.4 3.4 1.3-3.4 1.3L12 13.9l-1.3-3.4-3.4-1.3 3.4-1.3L12 4.5Z" />
      <path d="M18.5 14.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
      <path d="M6 15.5l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6.6-1.5Z" />
    </HeaderGlyph>
  )
}

/** Downward chevron — dropdown affordance placeholders (R83). */
export function ChevronDownIcon() {
  return (
    <HeaderGlyph strokeWidth={1.5}>
      <path d="m7 10 5 5 5-5" />
    </HeaderGlyph>
  )
}

/**
 * Collapsing list — the right-panel toggle (R83), matching Cherry's
 * ListCollapse shape for its 会话详情 entry.
 */
export function ListCollapseIcon() {
  return (
    <HeaderGlyph>
      <path d="M4 6h9M4 10h9M4 14h6M4 18h6" />
      <path d="M16 10l4 2-4 2" />
    </HeaderGlyph>
  )
}
