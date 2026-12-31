import { z } from 'zod'

import type { Model, Provider, StorePort } from '@infinia/v2-protocol'

import type { ModelCatalog } from '../context/index.js'

import { ProviderError } from './errors.js'
import { billingModeOf } from './billing.js'
import { customModelViews } from './custom-models.js'
import { effectiveKind, effectiveModelsOf } from './model-overrides.js'
import { isCatalogDefaultContext } from './model-listing.js'
import {
  StoredModelSchema,
  StoredProviderSchema,
  StoredSecretSchema,
  itemKey,
  modelsKey,
  readStored,
  secretKey,
} from './keys.js'
import type { StoredModel, StoredProvider } from './keys.js'

/*
 * HTTP view builders of the provider domain (S-15; card: 配置存 KV，apiKey 在
 * 私有键里只写不读). Extracted from `service.ts` to keep that file under the
 * 500-line ceiling — behaviour-preserving: the service passes its injected
 * store and catalog, these helpers do the reads and assemble the responses.
 * 〔2026-12-04 补，S-15 R48 / S-06 R25〕 the views materialize the R48/R25
 * fields: `enabled` (absent stored = true) and the effective `kind` on every
 * model, `headerNames` (never the write-only header values) and `enabled` on
 * every provider. Storage stays sparse — old records parse unchanged.
 */

/**
 * The `Model` views of one stored list (R36〔2026-12-04 补〕): model facts are
 * catalog data, read fresh — a list persisted before the catalog was wired
 * (or grew) answers the CURRENT windows without a re-sync; a catalog miss
 * keeps its stored number and is flagged when that number is the §3.8
 * conservative default. R48/R25: `enabled` (override `false` wins, else
 * true) and the effective `kind` (override ?? catalog ?? chat) always ride.
 * R28〔2026-12-05 补, card C12〕: when the caller supplies the provider's
 * overrides, every override-only id (a custom model) rides after the synced
 * rows with `custom: true` — visible like any model, S-15 R51. The sync
 * preview passes `includeCustom: false`: it views upstream↔stored SUBSETS,
 * where an override id outside the subset is not a custom model but a synced
 * row the subset happens to omit.
 */
export function toModelViews(
  catalog: ModelCatalog,
  providerId: string,
  entries: readonly StoredModel[],
  overrides: StoredProvider['models'] = undefined,
  options: { includeCustom?: boolean } = {},
): Model[] {
  const views = entries.map((entry) => {
    const known = catalog.find((limits) => limits.id === entry.id)
    const override = overrides?.[entry.id]
    const flagged = isCatalogDefaultContext(catalog, entry.id, entry.contextWindow)
    // R29〔2026-12-26 补〕: the view's price is the override's saved price only
    // — storage never persists one (the sync writes carry no price), so any
    // stray stored key is dropped and an unpriced model keeps the key absent
    // (never null, never 0, E70).
    const { pricing: storedPricing, ...row } = entry
    void storedPricing
    return {
      ...row,
      providerId,
      enabled: override?.enabled !== false,
      kind: effectiveKind(catalog, entry.id, override),
      ...(override?.pricing !== undefined ? { pricing: override.pricing } : {}),
      ...(known !== undefined ? { contextWindow: known.contextWindow } : {}),
      ...(flagged ? { contextWindowIsDefault: true } : {}),
    }
  })
  if (overrides === undefined || options.includeCustom === false) return views
  const syncedIds = new Set(entries.map((entry) => entry.id))
  return [...views, ...customModelViews(catalog, providerId, syncedIds, overrides)]
}

/** The provider's stored (persisted) model list; empty before the first sync. */
export async function storedModelsOf(store: Pick<StorePort, 'get'>, providerId: string): Promise<StoredModel[]> {
  const stored = await readStored(store, modelsKey(providerId), z.array(StoredModelSchema))
  return stored ?? []
}

/** `GET /providers/:id/models` body items: the stored list, catalog-adjusted. */
export async function modelViewsOf(
  store: Pick<StorePort, 'get'>,
  catalog: ModelCatalog,
  providerId: string,
): Promise<Model[]> {
  const record = await readStored(store, itemKey(providerId), StoredProviderSchema)
  return toModelViews(catalog, providerId, await storedModelsOf(store, providerId), record?.models)
}

/** The HTTP `Provider` view: record + `hasApiKey` (R23) + R43 summary + R48. */
export async function providerViewOf(
  store: Pick<StorePort, 'get'>,
  catalog: ModelCatalog,
  providerId: string,
): Promise<Provider | null> {
  const record = await readStored(store, itemKey(providerId), StoredProviderSchema)
  if (record === null) return null
  const secret = await readStored(store, secretKey(providerId), StoredSecretSchema)
  return {
    id: record.id,
    providerType: record.providerType,
    name: record.name,
    enabled: record.enabled ?? true,
    // R48: the view answers `null` (custom) for records without a preset link.
    presetId: record.presetId ?? null,
    ...(record.baseUrl !== undefined ? { baseUrl: record.baseUrl } : {}),
    hasApiKey: secret !== null,
    headerNames: Object.keys(record.headers ?? {}),
    // R29/R52〔2026-12-26 补〕: the view always carries the effective billing
    // mode (absent storage reads as `free`, E69 legacy records); `currency`
    // rides only when a value exists.
    billingMode: billingModeOf(record),
    ...(record.currency !== undefined ? { currency: record.currency } : {}),
    ...(record.models !== undefined ? { models: record.models } : {}),
    effectiveModels: effectiveModelsOf(catalog, record),
  }
}

/** Like {@link providerViewOf} but the id must exist (404 at the HTTP layer). */
export async function requireProviderView(
  store: Pick<StorePort, 'get'>,
  catalog: ModelCatalog,
  providerId: string,
): Promise<Provider> {
  const view = await providerViewOf(store, catalog, providerId)
  if (view === null) throw new ProviderError('PROVIDER_NOT_FOUND', `provider '${providerId}' does not exist`)
  return view
}
