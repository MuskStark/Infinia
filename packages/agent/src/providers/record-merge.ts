import type { CreateProviderBody, UpdateProviderBody } from '@infinia/v2-protocol'

import type { StoredProvider } from './keys.js'

/**
 * Stored-record assembly for provider create/patch (S-15; R43 model-map
 * semantics, R48〔2026-12-04 补〕 enablement/preset/custom headers). Extracted
 * from `service.ts` to keep it under the 500-line ceiling. Pure: absent body
 * fields keep the stored ones, present ones replace wholesale; an empty
 * `models`/`headers` map stores as absent (nothing to keep), and a `presetId`
 * of `null` clears the preset link. The write-only `headers` values live only
 * in this stored shape — the view layer (`views.ts`) projects `headerNames`.
 */

/** An empty map stores as absent — `{}` is "no overrides", not a map of none. */
function mapOrAbsent<T extends object>(map: T | undefined): T | undefined {
  return map === undefined || Object.keys(map).length === 0 ? undefined : map
}

/** The stored record for `POST /providers` (id assigned by the caller). */
export function providerRecordOfCreate(id: string, data: CreateProviderBody): StoredProvider {
  const base: StoredProvider = { id, providerType: data.providerType, name: data.name }
  const withBase = data.baseUrl === undefined ? base : { ...base, baseUrl: data.baseUrl }
  const models = mapOrAbsent(data.models)
  const withModels = models === undefined ? withBase : { ...withBase, models }
  const withPreset = data.presetId === null || data.presetId === undefined ? withModels : { ...withModels, presetId: data.presetId }
  const withEnabled = data.enabled === undefined ? withPreset : { ...withPreset, enabled: data.enabled }
  const headers = mapOrAbsent(data.headers)
  const withHeaders = headers === undefined ? withEnabled : { ...withEnabled, headers }
  // R29〔2026-12-26 补〕: the billing scalars ride like any other field.
  const withBilling = data.billingMode === undefined ? withHeaders : { ...withHeaders, billingMode: data.billingMode }
  return data.currency === undefined ? withBilling : { ...withBilling, currency: data.currency }
}

/** PATCH merge: absent keeps, present replaces wholesale (R43/R48). */
export function providerRecordOfPatch(record: StoredProvider, data: UpdateProviderBody): StoredProvider {
  const next: StoredProvider = { id: record.id, providerType: record.providerType, name: data.name ?? record.name }
  const baseUrl = data.baseUrl ?? record.baseUrl
  const withBase = baseUrl === undefined ? next : { ...next, baseUrl }
  const models = mapOrAbsent(data.models ?? record.models)
  const withModels = models === undefined ? withBase : { ...withBase, models }
  // `??` reads null as absent — the explicit check lets a body `null` clear.
  const presetId = data.presetId !== undefined ? data.presetId : record.presetId
  const withPreset = presetId === null || presetId === undefined ? withModels : { ...withModels, presetId }
  const enabled = data.enabled ?? record.enabled
  const withEnabled = enabled === undefined ? withPreset : { ...withPreset, enabled }
  const headers = mapOrAbsent(data.headers ?? record.headers)
  const withHeaders = headers === undefined ? withEnabled : { ...withEnabled, headers }
  // R29/R52〔2026-12-26 补〕: absent keeps the stored billing scalars, a
  // present value replaces (the R52 constraint on the merged mode lives in
  // `billing.ts`, raised by the service before this result is stored).
  const billingMode = data.billingMode ?? record.billingMode
  const withBilling = billingMode === undefined ? withHeaders : { ...withHeaders, billingMode }
  const currency = data.currency ?? record.currency
  return currency === undefined ? withBilling : { ...withBilling, currency }
}
