import type { PriceFact, PriceOf } from '@infinia/v2-protocol'
import { DEFAULT_MODEL_BUCKET } from '@infinia/v2-agent'
import type { ProviderService } from '@infinia/v2-agent'

import type { UsagePricingSource } from '@infinia/v2-server'

/**
 * The usage reads' price source (〔2026-12-26 补〕specs/http R52 over
 * specs/providers R29): `GET /usage` and `GET /usage/breakdown` are costed
 * at read time, and this is where the current prices come from. One lookup
 * is built per read — the global model list (enabled providers only, the
 * same order `resolveChat` walks) says which provider a model id belongs
 * to and what price it saved; a model id held by several providers takes
 * the first one listed.
 *
 * The `default` bucket (S-15 R41: logs that never pinned a model — they
 * follow `chat.defaultModelId`, which is how most sessions run) is priced
 * at the CURRENT default model's price, read through `defaultModelId`.
 * 〔2026-12-26 真机验证〕without this, a host whose every session follows
 * the default reported nearly all of its tokens as unpriced even though the
 * model had a price. The figure is approximate when the default model
 * changed inside the window — it is the best a bucket that names no model
 * can do, and it beats counting ordinary usage as unpriced.
 */
export function createUsagePricingSource(
  providers: ProviderService,
  defaultModelId: () => string | null = () => null,
): UsagePricingSource {
  return {
    priceOf: async (): Promise<PriceOf> => {
      const [modelsPage, providersPage] = await Promise.all([listEvery((cursor) => providers.listAllModels({ limit: 200, ...(cursor === null ? {} : { cursor }) })), listEvery((cursor) => providers.list({ limit: 200, ...(cursor === null ? {} : { cursor }) }))])
      const billing = new Map(providersPage.map((provider) => [provider.id, { mode: provider.billingMode ?? 'free', currency: provider.currency }]))
      const facts = new Map<string, PriceFact>()
      for (const model of modelsPage) {
        if (facts.has(model.id)) continue
        const provider = billing.get(model.providerId)
        const fact: PriceFact =
          provider === undefined || provider.mode !== 'api'
            ? { kind: 'zero' }
            : model.pricing === undefined || provider.currency === undefined
              ? { kind: 'unpriced' }
              : { kind: 'priced', pricing: model.pricing, currency: provider.currency }
        facts.set(model.id, fact)
      }
      // A model no enabled provider lists — a removed model — is unpriced,
      // never free and never a 0 cost; the default bucket takes the current
      // default model's fact while one is configured.
      return (modelId) =>
        facts.get(modelId) ??
        (modelId === DEFAULT_MODEL_BUCKET && defaultModelId() !== null ? facts.get(defaultModelId() ?? '') : undefined) ??
        { kind: 'unpriced' }
    },
  }
}

/**
 * Whether an enabled provider lists `modelId` (`GET /models` membership).
 * specs/subagents R16〔2026-12-26 真机验证〕: a sub-agent role model must
 * pass THIS before `resolveChat` — resolution alone falls back to the first
 * configured provider for an unknown id (S-15 R11), which would silently
 * run the child on a model the user never chose.
 */
export async function modelIsListed(providers: ProviderService, modelId: string): Promise<boolean> {
  const models = await listEvery((cursor) => providers.listAllModels({ limit: 200, ...(cursor === null ? {} : { cursor }) }))
  return models.some((model) => model.id === modelId)
}

/**
 * Drains a cursor-paginated listing into one array. Shared with the economy
 * candidate source (specs/economy R5), which pages the same two listings —
 * the caller's closure carries the provider service, so the helper stays
 * source-agnostic.
 */
export async function listEvery<T>(
  page: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  for (;;) {
    const result = await page(cursor)
    items.push(...result.items)
    if (result.nextCursor === null) return items
    cursor = result.nextCursor
  }
}
