// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: new Infinia module for the U3
// catalogue rows (specs/web R74) — Cherry's list shows every registry
// provider because its store pre-instantiates the whole catalogue; ours
// synthesizes the same visual list from the preset catalogue: presets
// without an instance render as placeholder rows in the fixed order of the
// real Cherry screenshot, after every instance row.
import type { Provider } from '@infinia/v2-protocol'

import { PROVIDER_PRESETS, type ProviderPreset } from '../presets.js'
import type { ProviderFilterMode } from './partition.js'

/**
 * The fixed catalogue order (R74): the first nineteen rows follow the real
 * Cherry settings screenshot (the Cherry Studio reference screenshot (archived outside the repository),
 * which is the enabled-first partition over Cherry's storage order with
 * 深度求索 enabled), the rest keep the registry order. Ids absent from the
 * catalogue (registry data drift) are ignored.
 */
const DEFAULT_ORDER_PREFIX: readonly string[] = [
  'deepseek',
  'cherryin',
  'silicon',
  'aihubmix',
  'ovms',
  'ocoolai',
  'zhipu',
  'alayanew',
  'dmxapi',
  'aionly',
  'burncloud',
  '302ai',
  'lanyun',
  'ph8',
  'sophnet',
  'ppio',
  'qiniu',
  'openrouter',
  'ollama',
]

/** Catalogue ids in display order: the fixed prefix, then the registry tail. */
export const CATALOG_PRESET_ORDER: readonly string[] = [
  ...DEFAULT_ORDER_PREFIX,
  ...PROVIDER_PRESETS.map((preset) => preset.id).filter((id) => !DEFAULT_ORDER_PREFIX.includes(id)),
]

export interface PlaceholderOptions {
  filterMode: ProviderFilterMode
  keywords: readonly string[]
  /** The localized label per preset (i18n); matched alongside name/id/description. */
  labelOf(preset: ProviderPreset): string
}

/**
 * The placeholder presets for the list (R74): catalogue presets with no
 * configured instance, kept under the 「已启用」 filter, matched by the same
 * keyword discipline as the instance rows, ordered by the fixed catalogue
 * order. Instance rows always come first in the column, so these render at
 * the list tail.
 */
export function placeholderPresets(
  providers: readonly Provider[],
  options: PlaceholderOptions,
): ProviderPreset[] {
  const configured = new Set(
    providers.filter((provider) => provider.presetId != null).map((provider) => provider.presetId as string),
  )
  const byId = new Map(PROVIDER_PRESETS.map((preset) => [preset.id, preset]))
  const matches: ProviderPreset[] = []
  for (const id of CATALOG_PRESET_ORDER) {
    const preset = byId.get(id)
    if (preset === undefined || configured.has(id)) continue
    if (options.filterMode === 'enabled') continue
    const label = options.labelOf(preset)
    // The same AND-shape as the instance rows' keyword matcher (R45), over a
    // preset's own haystack: id/name/description plus the localized label the
    // row actually shows.
    const haystack = `${preset.id} ${label} ${preset.name} ${preset.description}`.toLowerCase()
    if (!options.keywords.every((keyword) => haystack.includes(keyword.toLowerCase()))) continue
    matches.push(preset)
  }
  return matches
}
