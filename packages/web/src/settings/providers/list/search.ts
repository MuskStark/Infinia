// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the keyword-split + haystack
// shape of upstream `utils/providerDisplay.ts` (`getProviderSearchString`,
// `matchKeywordsInProvider`) and the per-provider models index of upstream
// `ProviderList.tsx`, rewritten for the Infinia Provider/Model resources —
// the pinyin matcher, the i18n label-key lookup and the canonical-preset
// branches became a preset-catalogue name lookup and a plain lowercase
// `includes`; `matchesSearchText` has no counterpart here.
import type { Model, Provider } from '@infinia/v2-protocol'

import { providerPresetOf } from '../presets.js'

/**
 * Lower-cased, whitespace-split query keywords (R45): `''` and blank input
 * yield no keywords, which the matcher reads as "everything matches".
 */
export function splitKeywords(searchText: string): string[] {
  return searchText
    .toLowerCase()
    .split(/\s+/)
    .filter((keyword) => keyword !== '')
}

/**
 * The provider's own search haystack: display name, id and — for a preset
 * instance — the catalogue preset name, so a user can find "ZhiPu" without
 * remembering how they named the instance (R45).
 */
export function providerSearchString(provider: Provider): string {
  const parts = [provider.name, provider.id]
  const preset = provider.presetId != null ? providerPresetOf(provider.presetId) : undefined
  if (preset !== undefined) parts.push(preset.name)
  return parts.join(' ')
}

/**
 * Per-provider concatenated model haystack (`label` + `id` per model),
 * folded into the keyword search so a user can jump to a provider by typing
 * a model name/id (R45). Upstream builds the same map over all models —
 * ours reads the shared `GET /models` cache the header pickers fill.
 */
export function buildProviderModelsIndex(models: readonly Model[]): ReadonlyMap<string, string> {
  const index = new Map<string, string>()
  for (const model of models) {
    const previous = index.get(model.providerId)
    const next = `${model.label} ${model.id}`
    index.set(model.providerId, previous !== undefined ? `${previous} ${next}` : next)
  }
  return index
}

/**
 * AND over the keywords — every keyword must occur in the provider haystack
 * (its own string plus, when present, the provider's models haystack).
 * Case-insensitive; no keywords matches everything (R45).
 */
export function matchKeywordsInProvider(
  keywords: readonly string[],
  provider: Provider,
  extraSearchString?: string,
): boolean {
  if (keywords.length === 0) return true
  const base = providerSearchString(provider)
  const haystack = (
    extraSearchString !== undefined && extraSearchString !== '' ? `${base} ${extraSearchString}` : base
  ).toLowerCase()
  // Keywords are normally pre-lowered by `splitKeywords`; lowercasing here
  // keeps the matcher case-insensitive for direct callers too.
  return keywords.every((keyword) => haystack.includes(keyword.toLowerCase()))
}
