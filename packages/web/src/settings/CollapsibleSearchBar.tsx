/*
 * Collapsible search bar for settings list headers (card U8, R88/R89; the
 * behaviour of Cherry Studio's `components/CollapsibleSearchBar.tsx`,
 * AGPL-3.0, rewritten for this project): collapsed it is a quiet search icon
 * button; clicking expands a 220px input that reports every keystroke through
 * `onSearch`; clearing the value collapses back to the icon. Colors come from
 * theme tokens, copy arrives via props.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { SearchIcon, XIcon } from './pageIcons.js'

export interface CollapsibleSearchBarProps {
  /** Current query; controlled so the parent owns the filtering. */
  value: string
  /** Keystroke sink (also receives '' on clear). */
  onSearch: (value: string) => void
  /** Input placeholder. */
  placeholder: string
  /** Accessible name of both the icon button and the input. */
  label: string
}

const TRIGGER_CLASS =
  'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const INPUT_CLASS =
  'h-7 w-full rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] pl-2 pr-7 text-[length:var(--fs-13)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function CollapsibleSearchBar(props: CollapsibleSearchBarProps): ReactNode {
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const collapse = (): void => {
    // A non-empty query keeps the field open — collapsing would hide the
    // active filter the row list is showing.
    if (props.value === '') setOpen(false)
  }

  const clear = (): void => {
    props.onSearch('')
    setOpen(false)
  }

  if (!open) {
    return (
      <button
        type="button"
        data-part="search-trigger"
        aria-label={props.label}
        title={props.label}
        onClick={() => {
          setOpen(true)
        }}
        className={TRIGGER_CLASS}
      >
        <SearchIcon />
      </button>
    )
  }

  return (
    <div data-part="search-field" className="relative h-7 w-[220px] shrink-0">
      <input
        ref={inputRef}
        type="text"
        value={props.value}
        placeholder={props.placeholder}
        aria-label={props.label}
        data-part="search-input"
        onChange={(event) => {
          props.onSearch(event.target.value)
        }}
        onBlur={collapse}
        onKeyDown={(event) => {
          if (event.key === 'Escape') clear()
        }}
        className={INPUT_CLASS}
      />
      <button
        type="button"
        aria-label={props.label}
        title={props.label}
        onClick={clear}
        onMouseDown={(event) => {
          // Keep the input's blur from stealing the click.
          event.preventDefault()
        }}
        className="absolute top-1/2 right-1.5 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent p-0 text-[color:var(--text-3)] transition-colors hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <XIcon />
      </button>
    </div>
  )
}
