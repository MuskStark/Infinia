import { z } from 'zod'

import {
  AddModelBodySchema,
  type Model,
  type ModelOverride,
  type StorePort,
} from '@infinia/v2-protocol'

import type { ModelCatalog } from '../context/index.js'

import { ProviderError, firstIssuePath } from './errors.js'
import { effectiveKind, effectiveModelFacts } from './model-overrides.js'
import { limitsFromCatalogDefaults } from './model-listing.js'
import {
  StoredModelSchema,
  StoredProviderSchema,
  itemKey,
  modelsKey,
  readStored,
  toStoredJson,
} from './keys.js'
import type { StoredProvider } from './keys.js'

/*
 * Custom models (S-06 R28〔2026-12-05 补, card C12〕; HTTP S-15 R51): a model
 * id that carries a `Provider.models` override but is not in the provider's
 * synced list. Visibility and routability derive entirely from the existing
 * override — no new storage shape beyond the `custom: true` view flag; the
 * synced-list key is never touched here. This file owns the view derivation
 * plus the add/remove operations; `service.ts` only delegates (500-line
 * ceiling), `views.ts` appends these views after the synced rows.
 */

/**
 * One custom view (R28/E64): facts = override ?? catalog ?? conservative
 * defaults (the R22 chain); `label` = the override displayName ?? id;
 * `contextWindowIsDefault` only when the shown window IS the §3.8 default —
 * the catalog lacks the id and the override did not pin a window. Synced ids
 * are skipped by the caller; these entries always carry `custom: true`.
 */
export function customModelView(
  catalog: ModelCatalog,
  providerId: string,
  modelId: string,
  override: ModelOverride,
): Model {
  const facts = effectiveModelFacts(catalog, modelId, override)
  return {
    id: modelId,
    providerId,
    label: override.displayName ?? modelId,
    contextWindow: facts.contextWindow,
    maxOutput: facts.maxOutput,
    // R36: flagged only when the displayed number is the conservative default.
    ...(override.contextWindow === undefined && limitsFromCatalogDefaults(catalog, modelId)
      ? { contextWindowIsDefault: true }
      : {}),
    enabled: override.enabled !== false,
    kind: effectiveKind(catalog, modelId, override),
    // R29〔2026-12-26 补〕: the saved price rides the view; absent = unpriced
    // (the key stays away entirely — never null, never 0, E70).
    ...(override.pricing !== undefined ? { pricing: override.pricing } : {}),
    custom: true,
  }
}

/**
 * The views of every override-only id of one provider (R28), ascending by id —
 * `views.ts` appends them after the synced rows.
 */
export function customModelViews(
  catalog: ModelCatalog,
  providerId: string,
  syncedIds: ReadonlySet<string>,
  overrides: Record<string, ModelOverride>,
): Model[] {
  return Object.entries(overrides)
    .filter(([modelId]) => !syncedIds.has(modelId))
    .map(([modelId, override]) => customModelView(catalog, providerId, modelId, override))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
}

/** The stored (synced) model ids of one provider — the custom-id complement. */
async function syncedIdsOf(store: Pick<StorePort, 'get'>, providerId: string): Promise<Set<string>> {
  const stored = await readStored(store, modelsKey(providerId), z.array(StoredModelSchema))
  return new Set((stored ?? []).map((entry) => entry.id))
}

/**
 * `POST /providers/:id/models` (S-15 R51/E67): parse the body, write one new
 * override entry into the provider record, answer the 201 `custom:true` view.
 * A duplicate id — already synced or already custom — is `MODEL_ALREADY_EXISTS`;
 * the synced-list key is never written and nothing is pre-filled.
 */
export async function addCustomModel(args: {
  store: StorePort
  catalog: ModelCatalog
  providerId: string
  body: unknown
}): Promise<Model> {
  const parsed = AddModelBodySchema.safeParse(args.body)
  if (!parsed.success) {
    throw new ProviderError('INVALID_BODY', 'add-model body failed schema validation', firstIssuePath(parsed.error))
  }
  const { id, ...override } = parsed.data
  const record = await readStored(args.store, itemKey(args.providerId), StoredProviderSchema)
  if (record === null) {
    throw new ProviderError('PROVIDER_NOT_FOUND', `provider '${args.providerId}' does not exist`)
  }
  if (record.models?.[id] !== undefined || (await syncedIdsOf(args.store, args.providerId)).has(id)) {
    throw new ProviderError('MODEL_ALREADY_EXISTS', `model '${id}' already exists on provider '${args.providerId}'`)
  }
  await writeOverrides(args.store, record, { ...(record.models ?? {}), [id]: override })
  return customModelView(args.catalog, args.providerId, id, override)
}

/**
 * `DELETE /providers/:id/models/:modelId` (S-15 R51/E68): delete the override
 * of a `custom:true` id; a synced id (even with an override) or an unknown id
 * is `MODEL_NOT_FOUND`. The last removal stores `models` as absent (the R43
 * "empty map = nothing to keep" convention).
 */
export async function removeCustomModel(args: {
  store: StorePort
  providerId: string
  modelId: string
}): Promise<void> {
  const record = await readStored(args.store, itemKey(args.providerId), StoredProviderSchema)
  if (record === null) {
    throw new ProviderError('PROVIDER_NOT_FOUND', `provider '${args.providerId}' does not exist`)
  }
  const custom =
    record.models?.[args.modelId] !== undefined && !(await syncedIdsOf(args.store, args.providerId)).has(args.modelId)
  if (!custom) {
    throw new ProviderError(
      'MODEL_NOT_FOUND',
      `model '${args.modelId}' is not a custom model of provider '${args.providerId}'`,
    )
  }
  const models: Record<string, ModelOverride> = { ...(record.models ?? {}) }
  delete models[args.modelId]
  await writeOverrides(args.store, record, models)
}

/** Persists the record with the next override map; an empty map stores absent. */
async function writeOverrides(
  store: StorePort,
  record: StoredProvider,
  models: Record<string, ModelOverride>,
): Promise<void> {
  const next: StoredProvider = { ...record }
  if (Object.keys(models).length === 0) delete next.models
  else next.models = models
  await store.set(itemKey(record.id), toStoredJson(next))
}
