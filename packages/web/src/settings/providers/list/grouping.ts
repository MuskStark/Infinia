// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `providerGrouping.ts` for the Infinia Provider resource (`presetProviderId`
// → `presetId`, `isEnabled` → the optional S-06 R48 `enabled` flag is NOT
// needed here — grouping is status-blind); the reorder helper
// `restoreProviderStatusSlots` was dropped because this card has no list
// drag-reorder.
import type { Provider } from '@infinia/v2-protocol'

/**
 * Sidebar entry produced by {@link groupProvidersByPreset} (R48).
 *
 * `single` keeps the provider visually flat (no chevron, no folding); `group`
 * folds together ≥2 providers that share the same `presetId` (e.g. two
 * deployments of the same catalogue preset). `members` is a non-empty tuple
 * so `members[0]` is statically known to exist.
 */
export type ProviderListEntry =
  | { kind: 'single'; provider: Provider }
  | { kind: 'group'; presetId: string; members: [Provider, ...Provider[]] }

/**
 * The set of `presetId`s that fold into a group: a preset qualifies only when
 * ≥2 providers in `providers` share it. Single source of truth for the
 * grouping threshold so callers don't reimplement the count (R48).
 */
export function getGroupedPresetIds(providers: readonly Provider[]): Set<string> {
  const counts = new Map<string, number>()
  for (const provider of providers) {
    const preset = provider.presetId
    if (preset == null) continue
    counts.set(preset, (counts.get(preset) ?? 0) + 1)
  }
  const grouped = new Set<string>()
  for (const [preset, count] of counts) {
    if (count >= 2) grouped.add(preset)
  }
  return grouped
}

/**
 * Folds same-preset providers into collapsible groups while preserving the
 * caller's order (R48).
 *
 * The group's position is anchored at the **first** member's index, so the
 * sidebar layout doesn't jump around when membership changes around the
 * 1↔2 threshold. Callers run this on the VISIBLE list, so a preset whose
 * second instance is filtered out falls back to a plain row.
 */
export function groupProvidersByPreset(providers: readonly Provider[]): ProviderListEntry[] {
  const groupedPresets = getGroupedPresetIds(providers)

  const entries: ProviderListEntry[] = []
  const groupIndexByPreset = new Map<string, number>()

  for (const provider of providers) {
    const preset = provider.presetId
    if (preset != null && groupedPresets.has(preset)) {
      const existingIndex = groupIndexByPreset.get(preset)
      if (existingIndex === undefined) {
        groupIndexByPreset.set(preset, entries.length)
        entries.push({ kind: 'group', presetId: preset, members: [provider] })
      } else {
        const existing = entries[existingIndex]
        if (existing !== undefined && existing.kind === 'group') {
          existing.members.push(provider)
        }
      }
    } else {
      entries.push({ kind: 'single', provider })
    }
  }

  return entries
}
