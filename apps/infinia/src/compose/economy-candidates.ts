import { catalogQuotaProxy } from '@infinia/v2-adapters'
import type { ProviderListQuery, ProviderPage } from '@infinia/v2-agent'
import { economyOrder, isLocalProvider } from '@infinia/v2-protocol'
import type { EconomyCandidate, Model, Provider } from '@infinia/v2-protocol'

import { listEvery } from './usage-pricing.js'

/**
 * The economy candidate source (specs/economy R5, card 经济模式·宿主): every
 * model of every ENABLED provider as one `EconomyCandidate`, rebuilt on each
 * call so the next delegation sees provider, price and catalog changes (R11).
 * The ranking itself is the protocol's pure `economyOrder` — the host and the
 * chat header read the same order from the same facts.
 */

/**
 * The provider-read seam the source pages (structural — the real
 * `ProviderService` satisfies it, tests stand a fake in). Both listings are
 * the R5-paged `GET /providers` / `GET /models` members.
 */
export interface EconomyProviderSource {
  list(query?: ProviderListQuery): Promise<ProviderPage<Provider>>
  listAllModels(query?: ProviderListQuery): Promise<ProviderPage<Model>>
}

/** Live reads the source needs: the providers plus the R10 local-model switch. */
export interface EconomyCandidateSourceOptions {
  providers: EconomyProviderSource
  /** `ext.models.economyLocalModels` (R10), read live per call; `undefined` = off. */
  includeLocal: () => boolean | Promise<boolean | undefined>
}

/**
 * Builds the source. The returned getter recomputes the candidates and their
 * economy order on EVERY call — prices, provider enablement and the settings
 * switch apply from the next delegation without a restart (R11). Candidates
 * rank free → subscription (quota proxy) → api priced → api unpriced, and
 * local models are dropped entirely unless the switch lets them in (R10).
 */
export function createEconomyCandidateSource(
  providers: EconomyProviderSource,
  includeLocal: () => boolean | Promise<boolean | undefined>,
): () => Promise<EconomyCandidate[]> {
  return async () => {
    const [models, providerPage] = await Promise.all([
      listEvery((cursor) => providers.listAllModels({ limit: 200, ...(cursor === null ? {} : { cursor }) })),
      listEvery((cursor) => providers.list({ limit: 200, ...(cursor === null ? {} : { cursor }) })),
    ])
    const providerById = new Map(providerPage.map((provider) => [provider.id, provider]))
    const candidates: EconomyCandidate[] = []
    const seen = new Set<string>()
    for (const model of models) {
      // R5: a model id listed by several providers keeps the FIRST one — the
      // same rule the usage pricing reads apply (usage-pricing.ts).
      if (seen.has(model.id)) continue
      seen.add(model.id)
      const provider = providerById.get(model.providerId)
      if (provider === undefined) continue
      const mode = provider.billingMode ?? 'free'
      candidates.push({
        modelId: model.id,
        billingMode: mode,
        // The protocol keeps `currency`/`pricing` api-only (S-06 R29 facts).
        ...(mode === 'api' && provider.currency !== undefined ? { currency: provider.currency } : {}),
        ...(mode === 'api' && model.pricing !== undefined ? { pricing: model.pricing } : {}),
        // R5: a subscription model's quota proxy comes from the bundled
        // catalog's public list price; `null` ranks it last of the tier.
        ...(mode === 'subscription' ? { quotaProxy: catalogQuotaProxy(model.id) } : {}),
        local: isLocalProvider(provider.presetId, provider.baseUrl),
      })
    }
    // R10: the local-model switch is read per call, so a settings flip
    // applies from the next delegation (R11).
    const local = await includeLocal()
    return economyOrder(candidates, { includeLocal: local === true })
  }
}
