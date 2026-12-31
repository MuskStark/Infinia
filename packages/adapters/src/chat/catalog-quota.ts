import { bundledModels } from '@cherrystudio/provider-registry/data/models'
import type { ModelPricing as RegistryModelPricing } from '@cherrystudio/provider-registry'

import { ECONOMY_CNY_PER_USD } from '@infinia/v2-protocol'

/**
 * R5 quota proxy (specs/economy R5): a `subscription` model's "consumption"
 * is proxied by the bundled `@cherrystudio/provider-registry` catalog's
 * public list price — input + output per 1M tokens, folded to the USD scale
 * with the ranking-only `ECONOMY_CNY_PER_USD` constant. Pure module: the
 * bundled snapshot is static data, the lookup is a pure function (same shape
 * as the web's catalog-pricing prefill, which never feeds this figure into a
 * displayed amount — S-15 R52 keeps currencies apart).
 */

/**
 * The proxy of one registry price, or `null` when there is none: the entry
 * carries no pricing, either leg is null, either leg names no currency, the
 * legs disagree, or the currency is neither USD nor CNY (nothing to rank by).
 * A sum on the USD scale only — a sort key, never shown or persisted.
 */
export function quotaProxyOf(pricing: RegistryModelPricing | undefined): number | null {
  const input = pricing?.input
  const output = pricing?.output
  if (input === undefined || output === undefined) return null
  if (input.perMillionTokens === null || output.perMillionTokens === null) return null
  if (input.currency === undefined || output.currency === undefined) return null
  if (input.currency !== output.currency) return null
  const rate = input.currency === 'CNY' ? 1 / ECONOMY_CNY_PER_USD : input.currency === 'USD' ? 1 : null
  if (rate === null) return null
  return (input.perMillionTokens + output.perMillionTokens) * rate
}

// Indexed once at module load: id → the entry's price. Duplicate ids keep the
// last entry (the catalog is flat — the same rule the web prefill applies).
const CATALOG_PRICING = new Map<string, RegistryModelPricing>()
for (const entry of bundledModels.models) {
  if (entry.pricing !== undefined) CATALOG_PRICING.set(entry.id, entry.pricing)
}

/**
 * R5: the bundled catalog's quota proxy for one model id — `null` when the
 * catalog has no usable public price for it (the candidate then ranks after
 * every proxied model within the subscription tier).
 */
export function catalogQuotaProxy(modelId: string): number | null {
  return quotaProxyOf(CATALOG_PRICING.get(modelId))
}
