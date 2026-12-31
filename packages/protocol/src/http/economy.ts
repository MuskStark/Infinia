import type { Currency, ModelPricing } from './provider.js'

/**
 * Economy mode's model ranking (specs/economy R5/R10): the one order every
 * usable model is tried in when a delegation picks its model automatically.
 * A pure function shared by the host runner (specs/subagents R16 step ③)
 * and the chat header, which names the model the next child will get.
 */
export interface EconomyCandidate {
  modelId: string
  billingMode: 'free' | 'subscription' | 'api'
  /** The provider's currency when it bills per use and saved a price. */
  currency?: Currency
  /** The user-saved price per 1M tokens of an `api` provider (S-06 R29). */
  pricing?: ModelPricing
  /** A `subscription` model's quota proxy: the bundled catalog's input + output list price. */
  quotaProxy?: number | null
  /** The provider is a local runtime — an Ollama / LM Studio preset or a loopback base URL (R10). */
  local?: boolean
}

/** Options of the ranking; the local-model switch is the settings role R10. */
export interface EconomyOrderOptions {
  /** `ext.models.economyLocalModels`: whether local models may be picked automatically. */
  includeLocal: boolean
}

/**
 * Ranking-only conversion of CNY prices to the USD scale. It never yields a
 * displayed amount (S-15 R52 keeps currencies apart).
 */
export const ECONOMY_CNY_PER_USD = 7.2

/** Tier of the economy order: lower runs the same simple task cheaper. */
const TIER = { free: 0, subscription: 1, apiPriced: 2, apiUnpriced: 3 } as const

/**
 * Whether a provider base URL points at this machine: `localhost`,
 * 127.0.0.0/8, `[::1]` or `0.0.0.0`. Anything that does not parse, or any
 * other host, is not local.
 */
export function isLoopbackBaseUrl(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined) return false
  let host: string
  try {
    host = new URL(baseUrl).hostname
  } catch {
    return false
  }
  return host === 'localhost' || host === '[::1]' || host === '0.0.0.0' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

/** Registry presets of model runtimes that run on the user's own hardware. */
export const LOCAL_RUNTIME_PRESETS: readonly string[] = ['ollama', 'lmstudio']

/**
 * Whether a provider is a local runtime (R10): created from the Ollama or
 * LM Studio preset — wherever it is reached — or addressed on this machine.
 */
export function isLocalProvider(presetId: string | null | undefined, baseUrl: string | undefined): boolean {
  return (presetId !== null && presetId !== undefined && LOCAL_RUNTIME_PRESETS.includes(presetId)) || isLoopbackBaseUrl(baseUrl)
}

/** A price sum on the USD scale; missing legs sort last within their tier. */
function sortKey(candidate: EconomyCandidate): [number, number] {
  switch (candidate.billingMode) {
    case 'free':
      return [TIER.free, 0]
    case 'subscription':
      return [TIER.subscription, candidate.quotaProxy ?? Number.POSITIVE_INFINITY]
    case 'api': {
      if (candidate.pricing === undefined || candidate.currency === undefined) return [TIER.apiUnpriced, 0]
      const rate = candidate.currency === 'CNY' ? 1 / ECONOMY_CNY_PER_USD : 1
      return [TIER.apiPriced, (candidate.pricing.input + candidate.pricing.output) * rate]
    }
  }
}

/** Every key of one candidate; ties fall through to the model id. */
function compare(left: EconomyCandidate, right: EconomyCandidate): number {
  const [leftTier, leftValue] = sortKey(left)
  const [rightTier, rightValue] = sortKey(right)
  if (leftTier !== rightTier) return leftTier - rightTier
  if (leftValue !== rightValue) return leftValue - rightValue
  return left.modelId < right.modelId ? -1 : left.modelId > right.modelId ? 1 : 0
}

/**
 * R5: the candidates in economy order — free, subscription (by quota proxy),
 * api priced (input + output), api unpriced; equal keys by model id so the
 * order is unique and stable. Local models are dropped entirely unless the
 * settings switch lets them in (R10). The input is not mutated.
 */
export function economyOrder(
  candidates: readonly EconomyCandidate[],
  options: EconomyOrderOptions,
): EconomyCandidate[] {
  return candidates.filter((candidate) => options.includeLocal || candidate.local !== true).sort(compare)
}

/** R5: the first model of the economy order, or `null` when none is left. */
export function economyModelId(candidates: readonly EconomyCandidate[], options: EconomyOrderOptions): string | null {
  return economyOrder(candidates, options)[0]?.modelId ?? null
}
