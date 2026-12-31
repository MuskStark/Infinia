import { describe, expect, it } from 'vitest'

import { bundledModels } from '@cherrystudio/provider-registry/data/models'

import { ECONOMY_CNY_PER_USD } from '@infinia/v2-protocol'

import { catalogQuotaProxy, quotaProxyOf } from './catalog-quota.js'

// R5 quota proxy (specs/economy R5): a subscription model's proxy is the
// bundled catalog's public list price, input + output per 1M tokens, folded
// to the USD scale with the ranking-only constant. Registry snapshot values
// reflect the installed @cherrystudio/provider-registry 0.9.0 (the same
// caveat as catalog.test.ts).

describe('quotaProxyOf (specs/economy R5)', () => {
  it('sums both legs of a USD price at rate 1', () => {
    expect(
      quotaProxyOf({ input: { perMillionTokens: 0.1, currency: 'USD' }, output: { perMillionTokens: 0.2, currency: 'USD' } }),
    ).toBeCloseTo(0.3, 12)
  })

  it('folds CNY legs to the USD scale with ECONOMY_CNY_PER_USD (E4)', () => {
    expect(
      quotaProxyOf({ input: { perMillionTokens: 2, currency: 'CNY' }, output: { perMillionTokens: 8, currency: 'CNY' } }),
    ).toBeCloseTo(10 / ECONOMY_CNY_PER_USD, 12)
  })

  it('is null when a leg is null, names no currency, or the legs disagree', () => {
    expect(
      quotaProxyOf({ input: { perMillionTokens: 1, currency: 'USD' }, output: { perMillionTokens: null, currency: 'USD' } }),
    ).toBeNull()
    expect(
      quotaProxyOf({ input: { perMillionTokens: 1, currency: 'USD' }, output: { perMillionTokens: 2 } }),
    ).toBeNull()
    expect(
      quotaProxyOf({ input: { perMillionTokens: 1, currency: 'USD' }, output: { perMillionTokens: 2, currency: 'CNY' } }),
    ).toBeNull()
  })

  it('is null when the entry carries no pricing at all', () => {
    expect(quotaProxyOf(undefined)).toBeNull()
  })
})

describe('catalogQuotaProxy (specs/economy R5)', () => {
  it('returns the catalog list-price sum for a bundled id', () => {
    const entry = bundledModels.models.find((model) => model.id === 'qwen-2-5-7b-instruct')
    if (entry?.pricing === undefined) throw new Error('expected the registry snapshot to price qwen-2-5-7b-instruct')
    const input = entry.pricing.input.perMillionTokens
    const output = entry.pricing.output.perMillionTokens
    if (input === null || output === null) throw new Error('expected both legs priced in the registry snapshot')
    expect(catalogQuotaProxy('qwen-2-5-7b-instruct')).toBeCloseTo(input + output, 12)
  })

  it('is null for an unpriced or unknown id (nothing to rank by)', () => {
    const unpriced = bundledModels.models.find((model) => model.pricing === undefined)
    if (unpriced === undefined) throw new Error('expected the registry snapshot to ship unpriced entries')
    expect(catalogQuotaProxy(unpriced.id)).toBeNull()
    expect(catalogQuotaProxy('no-such-model')).toBeNull()
  })
})
