// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see third_party/port-manifest.json); MODIFIED: the pure upstream↔stored diff of `ProviderSettings/utils/buildModelListSyncPreview.ts` (types from `types/modelSyncPreviewTypes.ts`) rewritten over our StoredModel/ProviderModelListing shapes — theirs wrap missing rows in `{model, removalReason}` and diff against a renderer-side model table; ours answer bare `Model` views plus the `unchanged` id list the three-section UI needs, add the selective-apply list builder behind S-15 R49, and take every fact (catalog, overrides) as arguments — no I/O (packages/agent rule).
import { SyncModelsBodySchema, type ModelSyncPreview, type SyncModelsBody } from '@infinia/v2-protocol'

import { ProviderError, firstIssuePath } from './errors.js'
import type { ModelCatalog } from '../context/index.js'

import { listingModelsOf } from './model-listing.js'
import { toModelViews } from './views.js'
import type { StoredModel } from './keys.js'
import type { ModelOverride } from '@infinia/v2-protocol'
import type { ProviderModelListing } from './factory.js'

/**
 * Sync preview and selective apply (S-15 R49〔2026-12-05 补, card C9〕; diff
 * semantics S-06 R26): pure helpers over the stored list, the upstream
 * listing, the static catalog and the provider's overrides — the service
 * supplies them from its injected store and factory. Nothing here touches
 * storage; the preview answers the diff without persisting (the route test
 * pins that) and the selected apply re-fetches the upstream listing instead
 * of caching the preview's result — the simpler of the card's two options.
 */

/** Upstream ids, first occurrence wins (a duplicated listing id is one model). */
function dedupeById(listings: readonly ProviderModelListing[]): ProviderModelListing[] {
  const seen = new Set<string>()
  const unique: ProviderModelListing[] = []
  for (const listing of listings) {
    if (seen.has(listing.id)) continue
    seen.add(listing.id)
    unique.push(listing)
  }
  return unique
}

function ascendingIds(entries: readonly { id: string }[]): string[] {
  return entries.map((entry) => entry.id).sort((a, b) => (a < b ? -1 : 1))
}

/**
 * The upstream ↔ stored diff (S-06 R26/E59): `added` = upstream-only ids as
 * fresh Model views, `missing` = stored-only ids as their stored views
 * (override facts ride, so a disabled stored model reports `enabled:false`),
 * `unchanged` = both, ascending. No catalog fallback lives here — the caller
 * refuses to run a preview without a real upstream listing (E60).
 */
export function buildSyncPreview(args: {
  catalog: ModelCatalog
  providerId: string
  stored: readonly StoredModel[]
  upstream: readonly ProviderModelListing[]
  overrides?: Record<string, ModelOverride> | undefined
}): ModelSyncPreview {
  const upstream = dedupeById(args.upstream)
  const storedIds = new Set(args.stored.map((entry) => entry.id))
  const upstreamIds = new Set(upstream.map((listing) => listing.id))
  const addedEntries = listingModelsOf(args.catalog, upstream.filter((listing) => !storedIds.has(listing.id)))
  const missingEntries = args.stored.filter((entry) => !upstreamIds.has(entry.id))
  // R28: no custom append here — the preview diffs the synced list against
  // the upstream, and both sections view subsets of it (an override id the
  // subset omits is a synced row, not a custom model).
  const viewOptions = { includeCustom: false }
  return {
    added: toModelViews(args.catalog, args.providerId, addedEntries, args.overrides, viewOptions),
    missing: toModelViews(args.catalog, args.providerId, missingEntries, args.overrides, viewOptions),
    unchanged: ascendingIds(args.stored.filter((entry) => upstreamIds.has(entry.id))),
  }
}

/**
 * The stored ids the upstream no longer lists and the selection does not
 * keep (S-15 R49): the apply deletes these entries **and** their override
 * entries — overrides are preserved unless the user unchecks the row.
 */
export function droppedMissingIds(
  stored: readonly StoredModel[],
  upstream: readonly ProviderModelListing[],
  keep?: readonly string[] | undefined,
): Set<string> {
  const upstreamIds = new Set(dedupeById(upstream).map((listing) => listing.id))
  const keepIds = new Set(keep ?? [])
  return new Set(
    stored.filter((entry) => !upstreamIds.has(entry.id) && !keepIds.has(entry.id)).map((entry) => entry.id),
  )
}

/**
 * The next stored list for a selected apply (S-15 R49/E53): fresh upstream
 * entries for the unchanged ids plus the `add` selection (absent `add` adds
 * every added id), original stored entries for the `keep` selection verbatim,
 * all ascending by id.
 */
export function selectiveSyncListOf(args: {
  catalog: ModelCatalog
  stored: readonly StoredModel[]
  upstream: readonly ProviderModelListing[]
  add?: readonly string[] | undefined
  keep?: readonly string[] | undefined
}): StoredModel[] {
  const upstream = dedupeById(args.upstream)
  const storedIds = new Set(args.stored.map((entry) => entry.id))
  const addIds = args.add === undefined ? null : new Set(args.add)
  const keptIds = new Set(args.keep ?? [])
  const fresh = listingModelsOf(
    args.catalog,
    upstream.filter((listing) => storedIds.has(listing.id) || addIds === null || addIds.has(listing.id)),
  )
  const kept = args.stored.filter((entry) => !upstream.some((listing) => listing.id === entry.id) && keptIds.has(entry.id))
  return [...fresh, ...kept].sort((a, b) => (a.id < b.id ? -1 : 1))
}

/**
 * The optional sync body (S-15 R49): `undefined`/absent = the wholesale
 * replace; anything present must parse as `{add?, keep?}` or it is an
 * `INVALID_BODY` (E54). `{}` — neither key present — is also the wholesale
 * replace (E55: the client's default sync posts an empty object). Returns
 * the parsed selection or `undefined`.
 */
export function parseSyncSelection(body: unknown): SyncModelsBody | undefined {
  if (body === undefined) return undefined
  const parsed = SyncModelsBodySchema.safeParse(body)
  if (!parsed.success) {
    throw new ProviderError('INVALID_BODY', 'sync body failed schema validation', firstIssuePath(parsed.error))
  }
  const { add, keep } = parsed.data
  if (add === undefined && keep === undefined) return undefined
  return {
    ...(add === undefined ? {} : { add }),
    ...(keep === undefined ? {} : { keep }),
  }
}
