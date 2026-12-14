/*
 * Stroke icons for the provider list column (card C1; the kebab arrives with
 * card C2): search, clear, filter, the group chevron and the row action
 * trigger. Drawn for this project — web does not depend on lucide-react
 * (upstream imports Search/X/Filter/ChevronRight/MoreVertical from it; same
 * rationale as settings/providers/icons.tsx): 24x24 viewBox, currentColor,
 * round joins, no text; colors are never set here.
 */
import type { ReactNode } from 'react'

function ListGlyph({ children, className }: { children: ReactNode; className?: string | undefined }): ReactNode {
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
      className={className}
    >
      {children}
    </svg>
  )
}

/** Magnifier — the search field's leading icon. */
export function SearchIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <ListGlyph className={className}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </ListGlyph>
  )
}

/** Cross — clears the search draft. */
export function ClearIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <ListGlyph className={className}>
      <path d="M6 6l12 12M18 6 6 18" />
    </ListGlyph>
  )
}

/** Funnel — the filter menu trigger. */
export function FilterIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <ListGlyph className={className}>
      <path d="M4 5h16l-6.5 8v5.5L10.5 21v-8L4 5Z" />
    </ListGlyph>
  )
}

/** Right-pointing chevron — rotates 90° when the group expands. */
export function ChevronRightIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <ListGlyph className={className}>
      <path d="m9 5.5 6.5 6.5L9 18.5" />
    </ListGlyph>
  )
}

/**
 * Vertical kebab — the row action-menu trigger (card C2; upstream draws
 * lucide MoreVertical, web draws locally). Filled dots, no stroke.
 */
export function KebabIcon({ className }: { className?: string | undefined }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle cx="12" cy="5" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="12" cy="19" r="1.75" />
    </svg>
  )
}
