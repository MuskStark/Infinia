/*
 * Pure derivation behind the header model picker's searchable panel (card
 * U-E; measurement/structure reference Cherry ModelSelector `filters.ts` +
 * `useModelSelectorData.ts`, written to our protocol facts): one flat row
 * per selectable entry, case-insensitive search across model and provider
 * names, and the capability tags our data can prove. No React, no I/O.
 */
import type { Model, Provider } from '@infinia/v2-protocol'

/**
 * The capability tags a row can carry (card U-E): reasoning comes from the
 * provider's stored per-model facts and the image tag from the model kind.
 * Cherry's vision / tool-use tags need facts our model list does not track
 * — they are omitted rather than guessed.
 */
export type PickerTag = 'reasoning' | 'image'

/** The follow-default row's stable key (the flat list's first entry). */
export const FOLLOW_ROW_KEY = 'follow'

export interface PickerRow {
  /** Flat navigation key: `follow` or the model id. */
  key: string
  /** `null` on the follow-default row. */
  modelId: string | null
  /** The row's foreground label (model name / the follow-default label). */
  title: string
  /** The muted second label (`| provider` / the followed model's name). */
  mutedTitle: string | null
  /** Drives the brand avatar; `null` renders the letter fallback. */
  provider: Provider | null
  /** The provider display name (avatar label + search text). */
  providerLabel: string
  /** The follow row is selected while the session has no pinned model. */
  selected: boolean
  tags: PickerTag[]
  /** Lowercased haystack: model name + provider name (+ follow labels). */
  searchText: string
}

/** The effective reasoning fact (override or effectiveModels summary, R64). */
export function reasoningFactOf(provider: Provider, modelId: string): boolean {
  return provider.effectiveModels?.[modelId]?.reasoning === true || provider.models?.[modelId]?.reasoning === true
}

/** The provable tags of one model row (card U-E: reasoning, image kind). */
export function capabilityTagsOf(model: Model, provider: Provider | null): PickerTag[] {
  const tags: PickerTag[] = []
  if (provider !== null && reasoningFactOf(provider, model.id)) tags.push('reasoning')
  if ((model.kind ?? 'chat') === 'image') tags.push('image')
  return tags
}

/** Case-insensitive substring match across the row's searchable text (U-E). */
export function rowMatchesSearch(row: PickerRow, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return row.searchText.toLowerCase().includes(needle)
}

/** A group survives a search only when at least one of its rows matches. */
export function groupHasMatches(
  group: { rows: PickerRow[] },
  query: string,
): boolean {
  return group.rows.some((row) => rowMatchesSearch(row, query))
}
