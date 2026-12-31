/*
 * Client economy candidates (specs/economy R5, R10): the pure builder that
 * turns the model/provider catalogs (GET /models, GET /providers — the same
 * queries the header pickers run) into the protocol's EconomyCandidate
 * list, and a thin `economyAutoModelId` over `economyModelId` so the header
 * names exactly the model the subagents' automatic step will pick (R7).
 * Facts per R5: one candidate per model id — a model id held by several
 * providers keeps the first listing, the same order the usage pricing
 * reads; the provider's `billingMode` (absent reads `free`, S-06 R29) with
 * its currency and the model's saved pricing only meaningful on `api`;
 * `subscription` proxies its quota through the bundled catalog's public
 * input + output list price (CNY folded by ECONOMY_CNY_PER_USD — a ranking
 * scale only, never displayed, S-15 R52); `local` flags loopback providers
 * (R10 gates them on the settings switch inside `economyModelId`). The
 * bundled catalog lookup comes from catalog-pricing.ts, whose snapshot is
 * static data — this module stays a pure function.
 */
import {
  ECONOMY_CNY_PER_USD,
  economyModelId,
  isLocalProvider,
  type EconomyCandidate,
  type Model,
  type Provider,
} from '@infinia/v2-protocol'

import { catalogPrice } from '../../settings/providers/models/catalog-pricing.js'

/**
 * The bundled catalog's input + output list price on the USD scale (R5's
 * quota proxy): a USD catalog price is used as is, a CNY one is folded by
 * `1 / ECONOMY_CNY_PER_USD`; `null` when neither currency is priced.
 */
function quotaProxyOf(modelId: string): number | null {
  const usd = catalogPrice(modelId, 'USD')
  const cny = catalogPrice(modelId, 'CNY')
  const priced = usd ?? cny
  if (priced === null) return null
  const rate = usd !== null ? 1 : 1 / ECONOMY_CNY_PER_USD
  return (priced.input + priced.output) * rate
}

/** One candidate per model id, in listing order — first listing wins (R5). */
export function economyCandidatesOf(models: Model[], providers: Provider[]): EconomyCandidate[] {
  const candidates: EconomyCandidate[] = []
  const seen = new Set<string>()
  for (const model of models) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    const provider = providers.find((candidate) => candidate.id === model.providerId)
    const billingMode = provider?.billingMode ?? 'free'
    const candidate: EconomyCandidate = {
      modelId: model.id,
      billingMode,
      local: isLocalProvider(provider?.presetId, provider?.baseUrl),
    }
    if (billingMode === 'api') {
      // R5: an api candidate prices by the user-saved legs in the provider
      // currency; other tiers carry no price facts.
      if (provider?.currency !== undefined) candidate.currency = provider.currency
      if (model.pricing !== undefined) candidate.pricing = model.pricing
    }
    if (billingMode === 'subscription') candidate.quotaProxy = quotaProxyOf(model.id)
    candidates.push(candidate)
  }
  return candidates
}

/**
 * The model the economy mode's automatic step would pick (R4 step ③, R7):
 * `null` when no candidate survives — the header then keeps its tooltips
 * and follow row silent instead of naming a model.
 */
export function economyAutoModelId(models: Model[], providers: Provider[], includeLocal: boolean): string | null {
  return economyModelId(economyCandidatesOf(models, providers), { includeLocal })
}
