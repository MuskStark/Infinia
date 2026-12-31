// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/ModelListSections.tsx` + `ModelListHeader.tsx`
// (trimmed) — the section anatomy (header row, group cards, rows, empty
// states) is kept; the DynamicVirtualList scroller became plain stacked
// sections, the search field, expansion command and loading spinner were
// dropped (out of this card, R63/R65), and group open state plus filter
// state live in local page memory. Card C10 (R69〔2026-12-05 补〕) re-added
// the upstream health wiring in its single-key shape: rows take the shared
// status dot and a per-row 检查 seam. Card C12 (R70〔2026-12-05 补〕) passes
// the custom-model 移除 seam down to the rows. Card U3 (R78〔2026-12-05
// 补〕): the count line is gone, the capability tabs render only while the
// pane's 筛选 toggle is open (`filterOpen`), and the empty state became
// Cherry's compact block — inline illustration, 「请选择模型」 title, the
// stored-key hint (「API 密钥已保存，请点击第一个模型以完成配置。」 when the
// provider has a key, the 同步模型 hint otherwise) and the 「同步默认模型」
// button that opens the pane's sync drawer.
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { Model, Provider } from '@infinia/v2-protocol'

import {
  calculateModelListDerivedState,
  groupModelEntries,
  type ModelListCapabilityFilter,
} from './derived.js'
import { ModelListGroup } from './group.js'
import { ModelListItem } from './item.js'
import { ModelTypeFilterTabs } from './tabs.js'
import { defaultCurrencyFor } from '../detail/billing.js'
import type { ModelHealthView } from '../detail/health/types.js'

export interface ModelListProps {
  provider: Provider
  models: readonly Model[]
  /** Disabled while the pane has no Api (the body dims already, R51). */
  disabled?: boolean
  /** Model ids with a PATCH in flight (R65) — their switches disable. */
  pendingModelIds?: ReadonlySet<string>
  /** The shared page-session health view per model (R69); absent = unchecked. */
  healthStatusOf?(modelId: string): ModelHealthView | undefined
  onToggleModel(model: Model, enabled: boolean): void
  /** One PATCH for the whole group (E126); receives the group's members. */
  onToggleGroup(models: readonly Model[], enabled: boolean): void
  /** The C8 edit drawer's seam; a placeholder in this card (E131). */
  onEditModel(model: Model): void
  /** The R69 per-row check seam; absent = no 检查 buttons. */
  onCheckModel?(model: Model): void
  /** The R70 custom-model removal seam; absent = no 移除 buttons. */
  onRemoveModel?(model: Model): void
  /** R78: the capability tabs render only while the pane's 筛选 is open. */
  filterOpen?: boolean
  /** R78: stored-key state of the provider (drives the empty-state copy). */
  hasApiKey?: boolean
  /** R78: opens the pane's sync drawer (the 同步默认模型 button). */
  onSyncModels?(): void
}

/** The effective reasoning fact of one model (override or summary, R64). */
function reasoningOf(provider: Provider, modelId: string): boolean {
  return provider.effectiveModels?.[modelId]?.reasoning === true || provider.models?.[modelId]?.reasoning === true
}

/** Small muted inbox illustration for the empty block (R78; drawn locally). */
function EmptyIllustration(): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="h-8 w-8 text-[color:var(--text-3)]"
    >
      <rect x="6" y="10" width="36" height="28" rx="3" />
      <path d="M6 24h10l3 5h10l3-5h10" />
    </svg>
  )
}

/**
 * The ported model-list body (R63/R65/R78): the pane's heading row lives in
 * the detail pane; this renders the capability tabs (while 筛选 is open),
 * then one collapsible card per derived group with its model rows, or the
 * compact empty block.
 */
export function ModelList({
  provider,
  models,
  disabled = false,
  pendingModelIds = new Set<string>(),
  healthStatusOf,
  onToggleModel,
  onToggleGroup,
  onEditModel,
  onCheckModel,
  onRemoveModel,
  filterOpen = true,
  hasApiKey = false,
  onSyncModels,
}: ModelListProps): ReactNode {
  const { t, i18n } = useTranslation()
  const [selectedFilter, setSelectedFilter] = useState<ModelListCapabilityFilter>('all')
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})

  const state = useMemo(() => calculateModelListDerivedState({ models, selectedFilter }), [models, selectedFilter])
  const sections = useMemo(() => groupModelEntries(state.filteredModels), [state.filteredModels])

  if (state.hasNoModels) {
    return (
      <div
        data-part="provider-models-empty"
        className="flex min-h-40 flex-col items-center justify-center gap-1.5 px-3 py-6 text-center"
      >
        <EmptyIllustration />
        <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">{t('app.providers.models.empty')}</p>
        <p className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
          {hasApiKey ? t('app.providers.models.emptyHint') : t('app.providers.models.emptyNoKey')}
        </p>
        {hasApiKey && onSyncModels !== undefined ? (
          <button
            type="button"
            data-part="provider-models-sync-default"
            disabled={disabled}
            onClick={onSyncModels}
            className="mt-2 h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          >
            {t('app.providers.models.syncDefault')}
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <div>
      {filterOpen ? (
        <div className="mt-2 flex min-w-0">
          <ModelTypeFilterTabs value={selectedFilter} onValueChange={setSelectedFilter} counts={state.capabilityModelCounts} />
        </div>
      ) : null}

      {state.hasVisibleModels ? (
        <div data-part="provider-models" className="mt-2 flex flex-col gap-2">
          {sections.map(([groupName, groupModels]) => {
            const open = openGroups[groupName] ?? true
            const groupEnabled = groupModels.every((model) => model.enabled !== false)
            return (
              <div key={groupName}>
                <ModelListGroup
                  groupName={groupName}
                  count={groupModels.length}
                  open={open}
                  groupEnabled={groupEnabled}
                  disabled={disabled || pendingModelIds.size > 0}
                  onToggleOpen={() => {
                    setOpenGroups((current) => ({ ...current, [groupName]: !open }))
                  }}
                  onToggleEnabled={(enabled) => {
                    onToggleGroup(groupModels, enabled)
                  }}
                />
                {open
                  ? groupModels.map((model) => (
                      <ModelListItem
                        key={model.id}
                        model={model}
                        reasoning={reasoningOf(provider, model.id)}
                        enabled={model.enabled !== false}
                        disabled={disabled}
                        pending={pendingModelIds.has(model.id)}
                        healthStatus={healthStatusOf?.(model.id)?.status}
                        // The resting currency follows the UI language (R169 ③, 〔2026-12-26 修订〕).
                        pricingCurrency={provider.billingMode === 'api' ? (provider.currency ?? defaultCurrencyFor(i18n.language)) : undefined}
                        onToggle={(enabled) => {
                          onToggleModel(model, enabled)
                        }}
                        onEdit={onEditModel}
                        onCheck={onCheckModel}
                        onRemove={onRemoveModel}
                      />
                    ))
                  : null}
              </div>
            )
          })}
        </div>
      ) : (
        <p className="py-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">{t('app.providers.list.noResults')}</p>
      )}
    </div>
  )
}
