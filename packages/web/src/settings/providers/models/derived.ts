// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/ModelList/modelListDerivedState.ts` and
// `shared/utils/model.ts` (`deriveModelGroupName`) — the capability filters
// collapse to our five `ModelKind`s (`chat` reads as the text tab), the
// upstream search/fuzzy scorer, failed-tab and stored-group options were
// dropped (no search box in this card; health checks arrive in card C10), and
// the entries gain a stable id sort inside each group plus an "ungrouped
// last" section order. The complete-map PATCH helpers re-home the retired
// ModelOverrides editor's save/reset logic (specs/web R65, the E17/E18
// contract).
import type { Model, ModelKind, ModelOverride, Provider } from '@infinia/v2-protocol'

// The filter tabs, in render order (upstream `MODEL_LIST_CAPABILITY_FILTERS`
// minus the video/speech/transcription kinds our protocol has no `ModelKind`
// for). `chat` maps onto the upstream `text` bucket (R63).
export const MODEL_LIST_CAPABILITY_FILTERS = ['all', 'text', 'image', 'embedding', 'audio', 'rerank'] as const

export type ModelListCapabilityFilter = (typeof MODEL_LIST_CAPABILITY_FILTERS)[number]
export type ModelListCapabilityCounts = Record<ModelListCapabilityFilter, number>

/** The effective kind of a model view; absent stored = `chat` (R48/R25). */
const kindOf = (model: Model): ModelKind => model.kind ?? 'chat'

/** The filter↦kind mapping; `text` is our label for the `chat` kind. */
export function matchesCapabilityFilter(model: Model, filter: ModelListCapabilityFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'text') return kindOf(model) === 'chat'
  return kindOf(model) === filter
}

export function applyModelFilters(models: readonly Model[], filter: ModelListCapabilityFilter): Model[] {
  if (filter === 'all') return [...models]
  return models.filter((model) => matchesCapabilityFilter(model, filter))
}

export function getCapabilityModelCounts(models: readonly Model[]): ModelListCapabilityCounts {
  const counts = Object.fromEntries(
    MODEL_LIST_CAPABILITY_FILTERS.map((filter) => [filter, 0]),
  ) as ModelListCapabilityCounts
  counts.all = models.length
  for (const model of models) {
    for (const filter of MODEL_LIST_CAPABILITY_FILTERS) {
      if (filter !== 'all' && matchesCapabilityFilter(model, filter)) counts[filter] += 1
    }
  }
  return counts
}

export interface ModelListDerivedState {
  filteredModels: Model[]
  capabilityModelCounts: ModelListCapabilityCounts
  modelCount: number
  hasVisibleModels: boolean
  hasNoModels: boolean
}

export function calculateModelListDerivedState(input: {
  models: readonly Model[]
  selectedFilter: ModelListCapabilityFilter
}): ModelListDerivedState {
  const capabilityModelCounts = getCapabilityModelCounts(input.models)
  const filteredModels = applyModelFilters(input.models, input.selectedFilter)
  return {
    filteredModels,
    capabilityModelCounts,
    modelCount: filteredModels.length,
    hasVisibleModels: filteredModels.length > 0,
    hasNoModels: input.models.length === 0,
  }
}

/** The group bucket models without a derivable group name fall into (其他). */
export const UNGROUPED_MODEL_GROUP_KEY = '__ungrouped__'

/**
 * Derive the model-list group from a model id — ported from Cherry Studio
 * `shared/utils/model.ts` `deriveModelGroupName` (AGPL-3.0): provider-prefixed
 * ids use the provider segment (`openai/gpt-4o` → `openai`); flat ids use
 * their family prefix (`deepseek-v3` → `deepseek`) only when it differs from
 * the whole id (`qwen3` has no family).
 */
export function deriveModelGroupName(modelId: string): string | undefined {
  const normalizedId = modelId.trim()
  const pathParts = normalizedId.split('/')
  if (pathParts.length > 1) return pathParts[0]?.trim() || undefined
  const familyName = normalizedId.split('-')[0]?.trim()
  return familyName !== '' && familyName !== normalizedId ? familyName : undefined
}

const byString = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Group models by their derived group name (R63/E123): sections sorted by
 * group name with the ungrouped bucket last, models sorted by id inside each
 * group. Returns ordered pairs — a record cannot carry the section order.
 */
export function groupModelEntries(models: readonly Model[]): Array<[string, Model[]]> {
  const grouped = new Map<string, Model[]>()
  for (const model of models) {
    const groupName = deriveModelGroupName(model.id) ?? UNGROUPED_MODEL_GROUP_KEY
    const bucket = grouped.get(groupName)
    if (bucket !== undefined) bucket.push(model)
    else grouped.set(groupName, [model])
  }
  const entries = Array.from(grouped.entries())
  for (const [, bucket] of entries) bucket.sort((a, b) => byString(a.id, b.id))
  return entries.sort(([a], [b]) => {
    if (a === UNGROUPED_MODEL_GROUP_KEY) return 1
    if (b === UNGROUPED_MODEL_GROUP_KEY) return -1
    return byString(a, b)
  })
}

/** Total model count across group sections (the header's number). */
export function countModelsInGroups(groups: ReadonlyArray<readonly [string, Model[]]>): number {
  return groups.reduce((acc, [, models]) => acc + models.length, 0)
}

/**
 * The COMPLETE `models` map with one model's override carrying `enabled`
 * (R65/E127): untouched entries are copied verbatim, a model without an
 * override gains exactly `{enabled}`. Pure — callers PATCH the result.
 */
export function withModelEnabled(
  provider: Pick<Provider, 'models'>,
  modelId: string,
  enabled: boolean,
): Record<string, ModelOverride> {
  const next: Record<string, ModelOverride> = { ...(provider.models ?? {}) }
  next[modelId] = { ...(next[modelId] ?? {}), enabled }
  return next
}

/** Like {@link withModelEnabled} for every model of one group (E126). */
export function withGroupEnabled(
  provider: Pick<Provider, 'models'>,
  modelIds: readonly string[],
  enabled: boolean,
): Record<string, ModelOverride> {
  const next: Record<string, ModelOverride> = { ...(provider.models ?? {}) }
  for (const modelId of modelIds) next[modelId] = { ...(next[modelId] ?? {}), enabled }
  return next
}

/** The COMPLETE map minus one model's override (E18/E26; last one → `{}`). */
export function withoutModelOverride(
  provider: Pick<Provider, 'models'>,
  modelId: string,
): Record<string, ModelOverride> {
  const next: Record<string, ModelOverride> = { ...(provider.models ?? {}) }
  delete next[modelId]
  return next
}
