// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderListContent.tsx` — the flat/grouped split, the group rendering
// contract and the 无结果 empty state are kept; the ReorderableList/Sortable
// integration, the block-reorder machinery and the drag-state plumbing were
// dropped (no list reorder in this card), so both paths render plain stacks
// through the caller's row renderer. Card U3 (R74): the catalogue
// placeholder rows render after the instances, inside the same viewport.
import type { Provider } from '@infinia/v2-protocol'
import type { ReactNode } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import type { ProviderPreset } from '../presets.js'
import { groupProvidersByPreset } from './grouping.js'
import { ProviderListGroup } from './group.js'

export interface ProviderListContentProps {
  visibleProviders: Provider[]
  selectedProviderId: string | null
  searchActive: boolean
  expandedGroups: Record<string, boolean>
  onToggleGroup(presetId: string): void
  renderItem(provider: Provider): ReactNode
  /** R74: presets without an instance, in the fixed catalogue order. */
  placeholderPresets?: ProviderPreset[]
  /** R74: renders one placeholder row (the caller owns its click/create). */
  renderPlaceholder?(preset: ProviderPreset): ReactNode
  /** The scrollable viewport the selected row scrolls within (R49). */
  scrollerRef(element: HTMLDivElement | null): void
}

/**
 * The scrollable list body (R45/R47/R48): presets with ≥2 visible instances
 * fold into collapsible groups anchored at their first member; a list
 * without any group renders as a flat stack; a filtered-away list shows the
 * 无结果 state; the R74 catalogue placeholder rows render after the
 * instances, inside the same viewport.
 */
export function ProviderListContent({
  visibleProviders,
  selectedProviderId,
  searchActive,
  expandedGroups,
  onToggleGroup,
  renderItem,
  placeholderPresets,
  renderPlaceholder,
  scrollerRef,
}: ProviderListContentProps): ReactNode {
  const { t } = useTranslation()
  const entries = useMemo(() => groupProvidersByPreset(visibleProviders), [visibleProviders])
  const placeholders = placeholderPresets ?? []
  const hasResults = visibleProviders.length > 0 || placeholders.length > 0
  const hasAnyGroup = entries.some((entry) => entry.kind === 'group')

  const renderPlaceholders = (): ReactNode =>
    renderPlaceholder !== undefined ? (
      <>
        {placeholders.map((preset) => (
          <div key={`preset:${preset.id}`}>{renderPlaceholder(preset)}</div>
        ))}
      </>
    ) : null

  const renderFlat = (): ReactNode => (
    <div className="flex flex-col">
      {visibleProviders.map((provider) => (
        <div key={provider.id}>{renderItem(provider)}</div>
      ))}
      {renderPlaceholders()}
    </div>
  )

  const renderGrouped = (): ReactNode => (
    <div className="flex flex-col">
      {entries.map((entry) => {
        if (entry.kind === 'single') {
          return <div key={`single:${entry.provider.id}`}>{renderItem(entry.provider)}</div>
        }
        // Force-expand while searching: the user is actively looking for
        // matches and shouldn't have to click through a chevron to see them.
        const expanded = searchActive || (expandedGroups[entry.presetId] ?? false)
        const containsSelected =
          selectedProviderId !== null && entry.members.some((member) => member.id === selectedProviderId)
        return (
          <ProviderListGroup
            key={`group:${entry.presetId}`}
            presetId={entry.presetId}
            members={entry.members}
            expanded={expanded}
            containsSelected={containsSelected}
            onToggle={() => {
              onToggleGroup(entry.presetId)
            }}
            renderItem={renderItem}
          />
        )
      })}
    </div>
  )

  return (
    <div ref={scrollerRef} data-part="provider-list-scroll" className="min-h-0 flex-1 overflow-y-auto pt-1.5">
      {hasResults ? (
        <>
          {hasAnyGroup ? renderGrouped() : renderFlat()}
          {hasAnyGroup ? renderPlaceholders() : null}
        </>
      ) : (
        <p className="px-2.5 py-6 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.providers.list.noResults')}
        </p>
      )}
    </div>
  )
}
