// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the filter-mode predicate and
// the stable enabled-first partition of upstream `ProviderList.tsx`
// (`filteredProviders` memo, L151–170) extracted into pure functions — the
// upstream visibility / ovms-specific branches were dropped (every Infinia
// provider is listable), `isEnabled` became the optional S-06 R48 `enabled`
// flag (absent = enabled), and the persisted filter cache became column
// state in provider-list.tsx.
import type { Provider } from '@infinia/v2-protocol'

import { matchKeywordsInProvider } from './search.js'

/** Sidebar filter modes (R46): the list is flat, so the filter is the only knob that hides rows. */
export type ProviderFilterMode = 'all' | 'enabled' | 'disabled'

/** S-06 R48: `enabled` is optional — absent (or a legacy record) reads as enabled. */
export function isProviderEnabled(provider: Provider): boolean {
  return provider.enabled !== false
}

/** 「已启用」keeps enabled rows only, 「已禁用」 disabled rows only, 「全部」 everything. */
export function matchesFilterMode(provider: Provider, mode: ProviderFilterMode): boolean {
  if (mode === 'enabled') return isProviderEnabled(provider)
  if (mode === 'disabled') return !isProviderEnabled(provider)
  return true
}

/**
 * Stable partition (R47): enabled providers first, disabled below, each side
 * preserving its relative order — the display never re-sorts, it only moves
 * disabled rows to the bottom.
 */
export function partitionEnabledFirst(providers: readonly Provider[]): Provider[] {
  return [
    ...providers.filter((provider) => isProviderEnabled(provider)),
    ...providers.filter((provider) => !isProviderEnabled(provider)),
  ]
}

export interface VisibleProvidersOptions {
  filterMode: ProviderFilterMode
  keywords: readonly string[]
  /** Per-provider model haystack from `buildProviderModelsIndex`; optional. */
  modelsIndex?: ReadonlyMap<string, string>
}

/**
 * The visible list (R45/R46/R47): filter mode, then keyword search, then the
 * enabled-first stable partition — in that order.
 */
export function visibleProviders(providers: readonly Provider[], options: VisibleProvidersOptions): Provider[] {
  const matched = providers.filter((provider) => {
    if (!matchesFilterMode(provider, options.filterMode)) return false
    return matchKeywordsInProvider(options.keywords, provider, options.modelsIndex?.get(provider.id))
  })
  return partitionEnabledFirst(matched)
}
