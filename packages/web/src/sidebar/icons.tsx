/*
 * Stroke icons for the session list bar (card F1.3), drawn for this project
 * — the nav rail icons (src/nav/icons.tsx) cover destinations, and the
 * upstream Sidebar imports lucide-react, which web does not depend on. The
 * geometry conventions follow the rail's icons: 24x24 viewBox, currentColor
 * stroke, fill none, round joins, no text; colors are never set here.
 */
import type { ReactNode } from 'react'

function SidebarGlyph({ children }: { children: ReactNode }) {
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

/** Small speech bubble marking each session row (matches the rail glyph). */
export function SessionRowIcon() {
  return (
    <SidebarGlyph>
      <path d="M20 10.5c0 3.6-3.6 6.5-8 6.5-.9 0-1.7-.1-2.5-.3l-4 2.8.9-3.1C4.9 15.1 4 12.9 4 10.5 4 6.9 7.6 4 12 4s8 2.9 8 6.5Z" />
    </SidebarGlyph>
  )
}

export function NewSessionIcon() {
  return (
    <SidebarGlyph>
      <path d="M12 5v14M5 12h14" />
    </SidebarGlyph>
  )
}

/** Three horizontal dots — the「⋯」row/menu affordance (card U4). */
export function MoreIcon() {
  return (
    <SidebarGlyph>
      <circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </SidebarGlyph>
  )
}

/** Downward chevron — dropdown affordance placeholders (card U4). */
export function ChevronDownIcon() {
  return (
    <SidebarGlyph>
      <path d="m7 10 5 5 5-5" />
    </SidebarGlyph>
  )
}

export function SearchIcon() {
  return (
    <SidebarGlyph>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </SidebarGlyph>
  )
}

/** Rightward chevron — the collapsed-project state (card P3, R111); also
 *  the expanded state's glyph, rotated 90° by the row (card U-A). */
export function ChevronRightIcon() {
  return (
    <SidebarGlyph>
      <path d="m10 7 5 5-5 5" />
    </SidebarGlyph>
  )
}

/**
 * Card U-A row-status glyphs (Cherry `ConversationRowStatus.tsx`: lucide's
 * Loader2 and CircleAlert at 12px), drawn in this file's conventions.
 */

/** Arc — the running spinner; the wrapper's animate-spin turns it. */
export function SpinnerIcon() {
  return (
    <SidebarGlyph>
      <path d="M21 12a9 9 0 1 1-9-9" />
    </SidebarGlyph>
  )
}

/** Alert circle — the cancelled/error state marker. */
export function AlertCircleIcon() {
  return (
    <SidebarGlyph>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.25" />
      <path d="M12 16.5v.01" />
    </SidebarGlyph>
  )
}

/**
 * Pushpin — the session row's trailing pin affordance (card V-E, specs/web
 * R158; Cherry `TopicListBody.tsx` renders lucide's PinIcon at 14px). The
 * row turns the glyph filled (`[&_svg]:fill-current`) while the session is
 * pinned — the closed head fills solid, the needle stays a stroke.
 */
export function PinIcon() {
  return (
    <SidebarGlyph>
      <path d="M8.5 4.5h7l-1.2 6.2 2.7 2.8H7l2.7-2.8Z" />
      <path d="M12 13.5v6" />
    </SidebarGlyph>
  )
}
