/*
 * Stored-model factories and the catalog-default test for the provider
 * service (specs/providers S-15; specs/web R36〔2026-12-04 补〕): the
 * upstream listing and the catalog fallback list, plus the read-time test
 * that marks conservative-default context windows so the UI can label them
 * as such. Pure functions over the static catalog; the two listing fetchers
 * at the bottom go through the injected factory — no direct I/O.
 */
import type { ProviderType } from '@infinia/v2-protocol'

import { contextOf } from '../context/index.js'
import type { ModelCatalog } from '../context/index.js'

import { ProviderError, messageOf, redactSecret } from './errors.js'
import { catalogForType, type ProviderChatFactory, type ProviderConnection, type ProviderModelListing } from './factory.js'
import type { StoredModel, StoredProvider, StoredSecret } from './keys.js'

/**
 * True when the catalog has no entry for the id — its limits came from the
 * §3.8 conservative defaults (specs/web R36〔2026-12-04 补〕).
 */
export function limitsFromCatalogDefaults(catalog: ModelCatalog, modelId: string): boolean {
  return !catalog.some((entry) => entry.id === modelId)
}

/**
 * R36, read time: the context window IS the conservative default — the
 * catalog lacks the id and the stored number equals the default `contextOf`
 * resolves to (a stale number from an older catalog is NOT flagged).
 */
export function isCatalogDefaultContext(
  catalog: ModelCatalog,
  modelId: string,
  contextWindow: number,
): boolean {
  return limitsFromCatalogDefaults(catalog, modelId) && contextWindow === contextOf(modelId, catalog).contextWindow
}

/** An upstream listing → stored entries (limits from the catalog or the defaults). */
export function listingModelsOf(catalog: ModelCatalog, listings: readonly ProviderModelListing[]): StoredModel[] {
  return listings.map((listing) => {
    const limits = contextOf(listing.id, catalog)
    return {
      id: listing.id,
      label: listing.label ?? listing.id,
      contextWindow: limits.contextWindow,
      maxOutput: limits.maxOutput,
    }
  })
}

/** The marked catalog fallback: type-shaped entries, display label = id. */
export function catalogModelsOf(catalog: ModelCatalog, providerType: ProviderType): StoredModel[] {
  return catalogForType(catalog, providerType).map((limits) => ({
    id: limits.id,
    label: limits.id,
    contextWindow: limits.contextWindow,
    maxOutput: limits.maxOutput,
  }))
}

/** The listing connection for one provider record (baseUrl + headers ride, R48). */
export function listingConnection(record: StoredProvider, apiKey: string): ProviderConnection {
  return {
    providerType: record.providerType,
    apiKey,
    ...(record.baseUrl === undefined ? {} : { baseUrl: record.baseUrl }),
    ...(record.headers === undefined ? {} : { extraHeaders: record.headers }),
  }
}

/**
 * One upstream listing attempt (2026-12-03 补 path, R48 headers): `null`
 * when the factory has no listing capability or the provider holds no key —
 * the wholesale sync's cue for the marked catalog fallback; a capability
 * that fails is classified and rethrown with the key redacted (R7/E20).
 */
export async function tryUpstreamListings(
  factory: ProviderChatFactory | undefined,
  record: StoredProvider,
  secret: StoredSecret | null,
): Promise<ProviderModelListing[] | null> {
  const listModels = factory?.listModels
  if (listModels === undefined || secret === null) return null
  try {
    return [...(await listModels(listingConnection(record, secret.apiKey), new AbortController().signal))]
  } catch (error) {
    throw new ProviderError(
      'UPSTREAM_PROVIDER_FAILED',
      redactSecret(`model listing failed: ${messageOf(error)}`, secret.apiKey),
    )
  }
}

/**
 * The upstream listing for the R49 preview and selected applies (S-06 R26):
 * like {@link tryUpstreamListings} but WITHOUT the catalog fallback — no
 * capability or no stored key is `UPSTREAM_PROVIDER_FAILED` (E60: a catalog
 * snapshot must not masquerade as the upstream, every stored model would
 * read as missing).
 */
export async function requireUpstreamListings(
  factory: ProviderChatFactory | undefined,
  record: StoredProvider,
  secret: StoredSecret | null,
): Promise<ProviderModelListing[]> {
  const listings = await tryUpstreamListings(factory, record, secret)
  if (listings === null) {
    throw new ProviderError(
      'UPSTREAM_PROVIDER_FAILED',
      `provider '${record.id}' cannot list models: no listModels capability or no stored API key`,
    )
  }
  return listings
}

/**
 * The deduped, id-sorted candidate list of one wholesale sync (the pre-R49
 * behaviour, E55): the upstream listing when one is possible, else the
 * marked per-type catalog fallback (card: 并标明).
 */
export async function wholesaleSyncEntries(
  factory: ProviderChatFactory | undefined,
  record: StoredProvider,
  secret: StoredSecret | null,
  catalog: ModelCatalog,
): Promise<{ entries: StoredModel[]; source: 'upstream' | 'catalog' }> {
  const listings = await tryUpstreamListings(factory, record, secret)
  if (listings === null) {
    // Both branches sort by id — the pre-R49 service did the same after the branch.
    const entries = catalogModelsOf(catalog, record.providerType).sort((a, b) => (a.id < b.id ? -1 : 1))
    return { entries, source: 'catalog' }
  }
  const byId = new Map<string, StoredModel>()
  for (const entry of listingModelsOf(catalog, listings)) byId.set(entry.id, entry)
  return { entries: [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1)), source: 'upstream' }
}
