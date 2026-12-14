// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListSearchField.tsx` — the wrap (icon + input + clear + trailing
// slot) and the Escape-clears behaviour are kept; the upstream lucide
// Search/X icons became local stroke glyphs and the heroui class
// compositions were rewritten to the Infinia tokens (PORT-PLAN §5 mapping).
import type { KeyboardEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ClearIcon, SearchIcon } from './icons.js'

export interface ProviderListSearchFieldProps {
  value: string
  onValueChange(value: string): void
  /** Optional trailing slot rendered to the right of the input (the filter trigger). */
  trailing?: ReactNode
}

const SEARCH_WRAP_CLASS =
  'flex h-8 items-center gap-1.5 rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] py-1 pl-2.5 pr-1'
const SEARCH_INPUT_CLASS =
  'min-w-0 flex-1 bg-transparent text-[length:var(--fs-14)] text-[color:var(--text)] outline-none placeholder:text-[color:var(--text-3)]'
const CLEAR_BUTTON_CLASS =
  'flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

/** The list column's search box (R45): Esc clears, a clear button appears while non-empty. */
export function ProviderListSearchField({
  value,
  onValueChange,
  trailing,
}: ProviderListSearchFieldProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div data-part="provider-list-search" className="flex items-center gap-1.5 pt-2.5">
      <div className={`${SEARCH_WRAP_CLASS} min-w-0 flex-1`}>
        <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[color:var(--text-3)]" />
        <input
          value={value}
          placeholder={t('app.providers.list.search')}
          onChange={(event) => {
            onValueChange(event.target.value)
          }}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              onValueChange('')
            }
          }}
          className={SEARCH_INPUT_CLASS}
        />
        {value !== '' ? (
          <button
            type="button"
            aria-label={t('app.providers.list.clear')}
            onClick={() => {
              onValueChange('')
            }}
            className={CLEAR_BUTTON_CLASS}
          >
            <ClearIcon className="h-2.5 w-2.5" />
          </button>
        ) : null}
        {trailing}
      </div>
    </div>
  )
}
