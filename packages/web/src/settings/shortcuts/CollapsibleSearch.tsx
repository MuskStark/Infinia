// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: simplified from the upstream
// CollapsibleSearchBar — no motion library on the web, a CSS width
// transition replaces the spring, tooltips are plain title attributes.
/*
 * Collapsible search for the shortcuts toolbar (card U7, specs/web/SPEC.md
 * R91): renders as a 32px icon button and expands to a 260px input on
 * click; clearing or blurring while empty collapses it again.
 */
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SearchIcon } from '../pages/data/icons.js'

export function CollapsibleSearch({
  value,
  onSearch,
  placeholder,
  testId,
}: {
  value: string
  onSearch: (text: string) => void
  placeholder: string
  testId?: string | undefined
}): ReactNode {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const collapse = (clear: boolean): void => {
    if (clear) onSearch('')
    setOpen(false)
  }

  return (
    <div
      data-part="shortcuts-search"
      data-testid={testId}
      data-open={open || undefined}
      className="relative flex h-8 items-center justify-end overflow-hidden transition-[width] duration-200"
      style={{ width: open ? 260 : 32 }}
    >
      <input
        ref={inputRef}
        type="text"
        data-part="shortcuts-search-input"
        aria-label={t('app.shortcuts.search.label')}
        placeholder={placeholder}
        value={value}
        tabIndex={open ? 0 : -1}
        onChange={(event) => onSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            collapse(true)
          }
        }}
        onBlur={() => {
          if (value === '') collapse(false)
        }}
        className="h-8 w-full rounded-full border border-[color:var(--border-strong)] bg-[color:var(--bg)] pr-8 pl-3.5 text-[length:var(--fs-14)] text-[color:var(--text)] transition-colors placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      />
      <button
        type="button"
        data-part="shortcuts-search-trigger"
        aria-label={t('app.shortcuts.search.label')}
        aria-hidden={open || undefined}
        tabIndex={open ? -1 : 0}
        title={t('app.shortcuts.search.label')}
        onClick={() => setOpen(true)}
        className="absolute right-0 flex size-8 cursor-pointer items-center justify-center rounded-[var(--r-sm)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        style={{ pointerEvents: open ? 'none' : 'auto' }}
      >
        <SearchIcon />
      </button>
    </div>
  )
}
