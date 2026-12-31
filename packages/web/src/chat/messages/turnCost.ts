/*
 * Turn cost readout, pure half (specs/web R169 ⑦⑧; specs/providers R29):
 * the maths is the protocol's own `costOf` — never a local re-derivation —
 * this module only adds the gate (a priced model of an API-billing provider
 * with a currency) and the display formatter (currency symbol from Intl,
 * ≤4 decimals, trailing zeros stripped). A turn whose model carries no
 * price, whose provider bills free (absent mode reads free, R29/E69) or
 * subscription, or whose facts are simply missing, has NO cost: every
 * helper answers null so the interface omits the readout entirely instead
 * of showing a zero (R169 ⑦: 不显示 ¥0).
 */
import { costOf, type CostAmount, type Model, type Provider } from '@infinia/v2-protocol'

/** The usage slice the cost reads (the protocol UsageSchema totals). */
export interface TurnUsageLike {
  readonly inputTokens: number
  readonly outputTokens: number
}

/** The total plus its two legs, all in the provider's one currency. */
export interface TurnCostLegs {
  readonly total: CostAmount
  readonly input: CostAmount
  readonly output: CostAmount
}

/**
 * The turn's cost split into its total and the 输入/输出 legs (R169 ⑦'s
 * hover-card pair). Each leg prices only its own tokens at the same
 * per-1M prices. Null under the exact conditions `turnCost` is.
 */
export function turnCostLegs(
  usage: TurnUsageLike,
  model: Model | undefined,
  provider: Provider | undefined,
): TurnCostLegs | null {
  if (model === undefined || model.pricing === undefined) return null
  if (provider === undefined || provider.billingMode !== 'api' || provider.currency === undefined) return null
  const { pricing } = model
  const { currency } = provider
  const leg = (tokens: number, kind: 'input' | 'output'): CostAmount =>
    costOf(
      { inputTokens: kind === 'input' ? tokens : 0, outputTokens: kind === 'output' ? tokens : 0 },
      pricing,
      currency,
    )
  return {
    total: costOf(usage, pricing, currency),
    input: leg(usage.inputTokens, 'input'),
    output: leg(usage.outputTokens, 'output'),
  }
}

/**
 * The settled turn's total cost (R169 ⑦'s trigger suffix and hover card).
 * Null when the turn has no billable price — the caller then renders
 * nothing rather than a zero.
 */
export function turnCost(
  usage: TurnUsageLike,
  model: Model | undefined,
  provider: Provider | undefined,
): CostAmount | null {
  return turnCostLegs(usage, model, provider)?.total ?? null
}

/** The global model list entry for an id (the task card's label lookup). */
export function modelOf(models: readonly Model[], modelId: string): Model | undefined {
  return models.find((model) => model.id === modelId)
}

/**
 * The pricing facts behind one model id: its `Model` view and the
 * `Provider` holding it (a model maps to its provider by `providerId`).
 * Null when either half is not in the lists — an unresolvable id prices
 * nothing.
 */
export function turnPricingOf(
  modelId: string | undefined,
  models: readonly Model[],
  providers: readonly Provider[],
): { model: Model; provider: Provider } | null {
  if (modelId === undefined || modelId === '') return null
  const model = modelOf(models, modelId)
  if (model === undefined) return null
  const provider = providers.find((candidate) => candidate.id === model.providerId)
  if (provider === undefined) return null
  return { model, provider }
}

export { formatCost, formatCosts } from '../../i18n/costFormat.js'
