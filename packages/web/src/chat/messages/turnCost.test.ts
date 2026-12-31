// specs/web R169 ⑦ / specs/providers R29 acceptance: the turn-cost readout's
// pure half — `turnCost` answers the protocol `costOf` only for a priced
// model of an API-billing provider with a currency (free / subscription /
// unpriced / unknown all answer null, never ¥0), the legs split the same
// usage at the same prices, and `formatCost` renders the currency symbol
// from Intl with at most 4 decimals and no trailing zeros.
import { describe, expect, it } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

import { formatCost, modelOf, turnCost, turnCostLegs, turnPricingOf } from './turnCost.js'

/** The E293 model: m-a on the API-billing provider, priced 2 / 8 CNY per 1M. */
const PRICED: Model = {
  id: 'm-a',
  providerId: 'p_1',
  label: 'DeepSeek Chat',
  contextWindow: 128000,
  maxOutput: 16384,
  pricing: { input: 2, output: 8 },
}

const API_CNY: Provider = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'deepseek',
  presetId: 'deepseek',
  hasApiKey: true,
  billingMode: 'api',
  currency: 'CNY',
}

/** The E293 turn usage: 1.5M input / 250k output. */
const USAGE = { inputTokens: 1_500_000, outputTokens: 250_000 }

describe('turnCost (specs/providers R29 costOf behind the R169 ⑦ gate)', () => {
  it('prices a settled turn of a priced model on an api provider', () => {
    expect(turnCost(USAGE, PRICED, API_CNY)).toEqual({ amount: 5, currency: 'CNY' })
  })

  it('is null for every non-api or incomplete billing fact — never ¥0', () => {
    const free: Provider = { ...API_CNY, billingMode: undefined, currency: undefined }
    const subscription: Provider = { ...API_CNY, billingMode: 'subscription' }
    const apiWithoutCurrency: Provider = { ...API_CNY, currency: undefined }
    const unpriced: Model = { ...PRICED, pricing: undefined }
    // Absent billingMode reads as free (specs/providers R29 / E69).
    expect(turnCost(USAGE, PRICED, free)).toBeNull()
    expect(turnCost(USAGE, PRICED, subscription)).toBeNull()
    expect(turnCost(USAGE, PRICED, apiWithoutCurrency)).toBeNull()
    expect(turnCost(USAGE, unpriced, API_CNY)).toBeNull()
    expect(turnCost(USAGE, undefined, API_CNY)).toBeNull()
    expect(turnCost(USAGE, PRICED, undefined)).toBeNull()
  })

  it('explicit zero prices are a fact, not an absence (E70)', () => {
    const zero: Model = { ...PRICED, pricing: { input: 0, output: 0 } }
    expect(turnCost(USAGE, zero, API_CNY)).toEqual({ amount: 0, currency: 'CNY' })
  })
})

describe('turnCostLegs', () => {
  it('splits the same usage at the same prices: 输入 ¥3 · 输出 ¥2 (E293)', () => {
    expect(turnCostLegs(USAGE, PRICED, API_CNY)).toEqual({
      total: { amount: 5, currency: 'CNY' },
      input: { amount: 3, currency: 'CNY' },
      output: { amount: 2, currency: 'CNY' },
    })
  })

  it('is null exactly when turnCost is null', () => {
    const subscription: Provider = { ...API_CNY, billingMode: 'subscription' }
    expect(turnCostLegs(USAGE, PRICED, subscription)).toBeNull()
    expect(turnCostLegs(USAGE, { ...PRICED, pricing: undefined }, API_CNY)).toBeNull()
  })
})

describe('turnPricingOf / modelOf', () => {
  const models = [PRICED, { ...PRICED, id: 'm-b', providerId: 'p_2', label: 'DeepSeek Reasoner' }]
  const providers = [API_CNY, { ...API_CNY, id: 'p_2', billingMode: 'subscription' as const, currency: undefined }]

  it('maps a model id onto its model and the provider holding it', () => {
    expect(turnPricingOf('m-a', models, providers)).toEqual({ model: PRICED, provider: API_CNY })
    expect(modelOf(models, 'm-b')?.label).toBe('DeepSeek Reasoner')
    expect(modelOf(models, 'm-unknown')).toBeUndefined()
    expect(turnPricingOf(undefined, models, providers)).toBeNull()
    expect(turnPricingOf('m-unknown', models, providers)).toBeNull()
    // The model exists but its provider is not in the list: null, not a guess.
    expect(turnPricingOf('m-b', models, [API_CNY])).toBeNull()
  })
})

describe('formatCost', () => {
  it('renders the symbol from Intl, ≤4 decimals, trailing zeros stripped', () => {
    expect(formatCost({ amount: 5, currency: 'CNY' }, 'zh')).toBe('¥5')
    expect(formatCost({ amount: 5.6, currency: 'CNY' }, 'zh')).toBe('¥5.6')
    expect(formatCost({ amount: 0.0123, currency: 'CNY' }, 'zh')).toBe('¥0.0123')
    // 0.0030 — the fourth decimal is a trailing zero: stripped.
    expect(formatCost({ amount: 0.003, currency: 'CNY' }, 'zh')).toBe('¥0.003')
    expect(formatCost({ amount: 1.2, currency: 'USD' }, 'en')).toBe('$1.2')
    // More precision than 4 decimals rounds away (R169 ⑥'s formatter rules) —
    // but a positive amount never prints as a bare 0 (which would read as free).
    expect(formatCost({ amount: 0.000001, currency: 'CNY' }, 'zh')).toBe('<¥0.0001')
    expect(formatCost({ amount: 0, currency: 'CNY' }, 'zh')).toBe('¥0')
  })
})
