// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListHeaderFilterMenu.tsx` — the funnel trigger + radio menu are
// kept; the upstream `agent` mode was dropped (it is a Cherry entry-point
// hint with no Infinia counterpart, R46 keeps 全部/已启用/已禁用), the lucide
// Filter icon became a local stroke glyph, heroui classes became Infinia
// tokens, and the trigger exposes `data-active` instead of an icon-only
// color switch.
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@infinia/v2-ui'

import { FilterIcon } from './icons.js'
import type { ProviderFilterMode } from './partition.js'

const FILTER_OPTIONS: { mode: ProviderFilterMode; labelKey: string }[] = [
  { mode: 'all', labelKey: 'app.providers.list.filter.all' },
  { mode: 'enabled', labelKey: 'app.providers.list.filter.enabled' },
  { mode: 'disabled', labelKey: 'app.providers.list.filter.disabled' },
]

const TRIGGER_CLASS =
  'flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent transition-colors hover:bg-[color:var(--bg-hover)] disabled:pointer-events-none disabled:opacity-30 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export interface ProviderListFilterMenuProps {
  filterMode: ProviderFilterMode
  onFilterChange(mode: ProviderFilterMode): void
}

/** The list column's filter menu (R46): 全部 / 已启用 / 已禁用, default 全部. */
export function ProviderListFilterMenu({ filterMode, onFilterChange }: ProviderListFilterMenuProps): ReactNode {
  const { t } = useTranslation()
  const hasActiveFilter = filterMode !== 'all'
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('app.providers.list.filter.label')}
          data-active={hasActiveFilter ? 'true' : 'false'}
          className={TRIGGER_CLASS}
        >
          <FilterIcon
            className={`h-3.5 w-3.5 shrink-0 ${hasActiveFilter ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-3)]'}`}
          />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-fit min-w-32 rounded-[var(--r-sm)] p-1.5">
        <DropdownMenuRadioGroup value={filterMode}>
          {FILTER_OPTIONS.map(({ mode, labelKey }) => (
            <DropdownMenuRadioItem
              key={mode}
              value={mode}
              data-mode={mode}
              onSelect={() => {
                onFilterChange(mode)
              }}
            >
              {t(labelKey)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
