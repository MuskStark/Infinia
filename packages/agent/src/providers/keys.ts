import { z } from 'zod'

import {
  JsonValueSchema,
  ModelSchema,
  ProviderSchema,
  type JsonValue,
  type Model,
  type Provider,
  type StorePort,
} from '@infinia/v2-protocol'

/**
 * Store keys and persisted shapes of the provider domain (S-15 Provider
 * resources; card: configuration lives in the KV store, not the environment).
 * Three keys per provider: the public record, the private `apiKey` value
 * (R23: write-only — reads map it to `hasApiKey`) and the synced model list.
 */

/** Key holding the id sequence counter (`p_<seq>` ids). */
export const PROVIDER_SEQ_KEY = 'providers/seq'
/** Prefix of the public provider records (`Provider` without `hasApiKey`). */
export const PROVIDER_ITEM_PREFIX = 'providers/item/'
/** Prefix of the private API-key values; never rendered into any response. */
export const PROVIDER_SECRET_PREFIX = 'providers/secret/'
/** Prefix of the per-provider synced model lists (`Model` without `providerId`). */
export const PROVIDER_MODELS_PREFIX = 'providers/models/'
/** Public provider id prefix (S-15 resource field table). */
export const PROVIDER_ID_PREFIX = 'p_'

/**
 * Persisted public record: the Provider resource minus the view-only surface
 * (`hasApiKey`, R23; `headerNames`, R48) plus the write-only `headers` values
 * (R48) — the response schema has no `headers` field, so values can never
 * reach a response through the view type.
 */
export const StoredProviderSchema = ProviderSchema.omit({ hasApiKey: true, headerNames: true }).extend({
  headers: z.record(z.string(), z.string()).optional(),
})
export type StoredProvider = z.infer<typeof StoredProviderSchema>

/** Persisted synced-model entry: the Model resource minus the provider back-ref. */
export const StoredModelSchema = ModelSchema.omit({ providerId: true })
export type StoredModel = z.infer<typeof StoredModelSchema>

/** Persisted private value under {@link PROVIDER_SECRET_PREFIX}. */
export const StoredSecretSchema = z.strictObject({ apiKey: z.string() })
export type StoredSecret = z.infer<typeof StoredSecretSchema>

/** `Provider` resource as the HTTP layer renders it (R23). */
export type ProviderView = Provider

/** `Model` resource as the HTTP layer renders it. */
export type ModelView = Model

/**
 * The private key slot's two operations (R23): the value is write-only — an
 * empty string counts as "no key" and is never stored, reads answer the
 * parsed `StoredSecret` or `null`. Extracted from `service.ts` (500-line
 * ceiling); the slot's shapes and key derivation live in this file anyway.
 */
export function writeSecretOf(store: StorePort, providerId: string, apiKey: string | undefined): Promise<void> {
  if (apiKey === undefined || apiKey === '') return Promise.resolve()
  return store.set(secretKey(providerId), toStoredJson(StoredSecretSchema.parse({ apiKey })))
}

export function readSecretOf(store: Pick<StorePort, 'get'>, providerId: string): Promise<StoredSecret | null> {
  return readStored(store, secretKey(providerId), StoredSecretSchema)
}

export function itemKey(providerId: string): string {
  return `${PROVIDER_ITEM_PREFIX}${providerId}`
}

export function secretKey(providerId: string): string {
  return `${PROVIDER_SECRET_PREFIX}${providerId}`
}

export function modelsKey(providerId: string): string {
  return `${PROVIDER_MODELS_PREFIX}${providerId}`
}

/**
 * Where a provider's model list came from (2026-12-03 补): `upstream` (a real
 * listing), `seed` (typed by the user at creation) or `catalog` (the generic
 * fallback stored when no listing was possible). A catalog-shaped list says
 * nothing about which model the vendor serves, so the connection test must
 * not pick a probe model from it.
 */
export const PROVIDER_MODELS_SOURCE_PREFIX = 'providers/models-source/'

export type ModelsSource = 'upstream' | 'seed' | 'catalog'

export function modelsSourceKey(providerId: string): string {
  return `${PROVIDER_MODELS_SOURCE_PREFIX}${providerId}`
}

/** Provider id of a stored key, or `null` for foreign keys. */
export function idOfKey(key: string, prefix: string): string | null {
  if (!key.startsWith(prefix)) return null
  const id = key.slice(prefix.length)
  return id === '' ? null : id
}

/** Reads and validates one stored value; corrupt values read as absent. */
export async function readStored<T extends z.ZodType>(
  store: Pick<StorePort, 'get'>,
  key: string,
  schema: T,
): Promise<z.output<T> | null> {
  const raw = await store.get(key)
  if (raw === null) return null
  const parsed = schema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** Persists a value after clamping it to the JSON domain the store accepts. */
export function toStoredJson(value: unknown): JsonValue {
  return JsonValueSchema.parse(value)
}
