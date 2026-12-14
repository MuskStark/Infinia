/*
 * Stroke icons for the U8 settings pages (R88/R89/R90): the MCP list and
 * detail chrome, the skills page chrome and the shared search bar. Drawn for
 * this project — web does not depend on lucide-react (same 24x24 geometry
 * contract as navIcons.tsx); the glyph shapes follow the icons Cherry Studio
 * renders in the same spots (Filter / Search / Plus / ChevronDown / Check /
 * ArrowLeft / Delete / Save / Play / MoreHorizontal / Settings / FolderOpen /
 * RefreshCw / X), redrawn by hand. Color is never set here — the hosting
 * element's text color drives the stroke.
 */
import type { ReactNode } from 'react'

function Glyph({ children, className }: { children: ReactNode; className?: string | undefined }) {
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
      className={className ?? 'h-4 w-4 shrink-0'}
    >
      {children}
    </svg>
  )
}

export type PageIconProps = { className?: string }

/** Funnel — list filter triggers (Cherry Filter). */
export function FilterIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M4 5.4h16l-6.2 7.2v5.6l-3.6 1.6v-7.2Z" />
    </Glyph>
  )
}

/** Magnifier — collapsed search trigger (Cherry Search). */
export function SearchIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <circle cx="11" cy="11" r="6.4" />
      <path d="m15.8 15.8 4.5 4.5" />
    </Glyph>
  )
}

/** Plus — add buttons (Cherry Plus). */
export function PlusIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Glyph>
  )
}

/** Down chevron — split-button menus (Cherry ChevronDown). */
export function ChevronDownIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="m6 9.5 6 6 6-6" />
    </Glyph>
  )
}

/** Check mark — selected filter menu rows (Cherry Check). */
export function CheckIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Glyph>
  )
}

/** Left arrow — detail back buttons (Cherry ArrowLeft). */
export function ArrowLeftIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </Glyph>
  )
}

/** Trash bin — delete actions (Cherry DeleteIcon). */
export function TrashIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M4.5 6.5h15" />
      <path d="M8 6.5V5a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 16 5v1.5" />
      <path d="M6.5 6.5 7.4 19a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12.5" />
      <path d="M10 10.5v6M14 10.5v6" />
    </Glyph>
  )
}

/** Floppy disk — save action (Cherry SaveIcon). */
export function SaveIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M5 5.5A1.5 1.5 0 0 1 6.5 4h9L20 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 5 18.5Z" />
      <path d="M8.5 4v4.5h7" />
      <path d="M8.5 20v-6h7v6" />
    </Glyph>
  )
}

/** Play triangle — skill launch actions (Cherry Play). */
export function PlayIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M7.5 5.5v13l11-6.5Z" />
    </Glyph>
  )
}

/** Three dots — overflow menus (Cherry MoreHorizontal). */
export function MoreIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M6 12h.01M12 12h.01M18 12h.01" />
    </Glyph>
  )
}

/** Gear — skills page settings (Cherry Settings). */
export function GearIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.2 13.5 5.6a7 7 0 0 1 2 .8l2.6-.7 1.7 3-2 1.9a7 7 0 0 1 0 2.3l2 1.9-1.7 3-2.6-.7a7 7 0 0 1-2 .8L12 20.8l-1.5-2.4a7 7 0 0 1-2-.8l-2.6.7-1.7-3 2-1.9a7 7 0 0 1 0-2.3l-2-1.9 1.7-3 2.6.7a7 7 0 0 1 2-.8Z" />
    </Glyph>
  )
}

/** Folder — open-in-folder actions (Cherry FolderOpen). */
export function FolderIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9v9A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18Z" />
    </Glyph>
  )
}

/** Circular arrows — update check action (Cherry RefreshCw). */
export function RefreshIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9" />
      <path d="M19.5 4.5V9H15" />
      <path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15" />
      <path d="M4.5 19.5V15H9" />
    </Glyph>
  )
}

/** X — search clear (Cherry X). */
export function XIcon({ className }: PageIconProps) {
  return (
    <Glyph className={className}>
      <path d="m6 6 12 12" />
      <path d="m18 6-12 12" />
    </Glyph>
  )
}
