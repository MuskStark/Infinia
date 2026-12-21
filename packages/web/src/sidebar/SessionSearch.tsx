/*
 * The sidebar search field (card W-E, specs/web R164; Cherry
 * `ResourceList.Search`, ResourceList.tsx:129-146 — AGPL-3.0 read-only
 * reference, measurements only): a relative wrapper, a 12px magnifier glyph
 * absolutely centred at left-2 in --text-3, and a bordered subtle-fill input
 * with the house focus ring (Cherry's border-ring swap maps to our --focus
 * token). Controlled from SessionSidebar's lifted query state — the filter is
 * client-side only (R164's decision: no server call) and applies on every
 * keystroke without debounce.
 */
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import { SearchIcon } from './icons.js'

export interface SessionSearchProps {
  /** The lifted query; the input renders exactly it (controlled, R164). */
  query: string
  /** Every keystroke reports the whole new value — no debounce (client list only). */
  onChange: (query: string) => void
}

export function SessionSearch({ query, onChange }: SessionSearchProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div className="px-2 pb-1 pt-1.5">
      <div className="relative">
        <span
          aria-hidden="true"
          data-part="session-search-glyph"
          className="pointer-events-none absolute top-1/2 left-2 flex -translate-y-1/2 text-[color:var(--text-3)] [&_svg]:h-3 [&_svg]:w-3"
        >
          <SearchIcon />
        </span>
        <input
          type="text"
          data-part="session-search"
          value={query}
          placeholder={t('app.sidebar.search')}
          aria-label={t('app.sidebar.search')}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 w-full rounded-lg border border-[color:var(--border-strong)] bg-[color:var(--bg-subtle)] pr-2 pl-7 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        />
      </div>
    </div>
  )
}
