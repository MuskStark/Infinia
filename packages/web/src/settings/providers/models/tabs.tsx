// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelTypeFilterTabs.tsx` — the five-kind row
// (upstream's video/speech/transcription tabs have no protocol kind here),
// the extra-tabs/failed plumbing and the HorizontalScrollContainer +
// InfoTooltip wrappers were dropped, icons are omitted (labels + counts),
// and the optimistic-selection transition is kept.
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsList, TabsTrigger } from '@infinia/v2-ui'

import { MODEL_LIST_CAPABILITY_FILTERS, type ModelListCapabilityCounts, type ModelListCapabilityFilter } from './derived.js'

const FILTERS: readonly ModelListCapabilityFilter[] = MODEL_LIST_CAPABILITY_FILTERS

export interface ModelTypeFilterTabsProps {
  value: ModelListCapabilityFilter
  onValueChange(filter: ModelListCapabilityFilter): void
  counts: ModelListCapabilityCounts
  /** Hides zero-count kind tabs; the active tab always renders. */
  hideEmptyFilters?: boolean
}

/**
 * The model-type filter tab row (R63): 全部 + one tab per kind (label +
 * count). The local mirror keeps the active tab's aria-selected immediate;
 * the upstream virtualized-list transition wrapper was dropped with the
 * virtualization itself (a plain state lift re-filters the small list).
 */
export function ModelTypeFilterTabs({
  value,
  onValueChange,
  counts,
  hideEmptyFilters = false,
}: ModelTypeFilterTabsProps): ReactNode {
  const { t } = useTranslation()
  const [currentValue, setCurrentValue] = useState<ModelListCapabilityFilter>(value)

  useEffect(() => {
    setCurrentValue(value)
  }, [value])

  const handleValueChange = (next: string): void => {
    if (!(MODEL_LIST_CAPABILITY_FILTERS as readonly string[]).includes(next)) return
    setCurrentValue(next as ModelListCapabilityFilter)
    onValueChange(next as ModelListCapabilityFilter)
  }

  const visible = FILTERS.filter(
    (filter) => !hideEmptyFilters || counts[filter] > 0 || filter === value,
  )

  return (
    <Tabs value={currentValue} onValueChange={handleValueChange}>
      <TabsList data-part="model-filter-tabs" className="h-8 w-full justify-start gap-1 bg-transparent p-0">
        {visible.map((filter) => (
          <TabsTrigger
            key={filter}
            value={filter}
            className="h-7 cursor-pointer gap-1.5 rounded-[var(--r-sm)] border border-transparent px-2.5 text-[length:var(--fs-12)] font-normal text-[color:var(--text-2)] shadow-none data-[state=active]:border-[color:var(--border-strong)] data-[state=active]:bg-[color:var(--bg-subtle)] data-[state=active]:text-[color:var(--text)]"
          >
            <span className="truncate">{t(`app.providers.models.type.${filter}` as const)}</span>
            {/* The count joins the accessible name (JSX drops inter-element
                whitespace, so the space is explicit). */}
            {' '}
            <span className="text-[color:var(--text-3)]">{counts[filter]}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
