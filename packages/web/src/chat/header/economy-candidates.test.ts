/*
 * economyCandidatesOf / economyAutoModelId (specs/economy R5, R10): the
 * client-side candidate builder over the model/provider catalogs — one
 * candidate per model id (first listing wins), the provider's billing mode
 * with `free` when no provider is left, api pricing/currency only for api
 * providers, subscription quota proxies from the bundled catalog (CNY
 * folded by ECONOMY_CNY_PER_USD, ranking only — S-15 R52), and the loopback
 * local flag (R10). The bundled catalog price lookup is mocked so the
 * conversion and the null cases are hermetic.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Model, Provider } from '@infinia/v2-protocol'

vi.mock('../../settings/providers/models/catalog-pricing.js', () => ({
  // Fixed catalog table: m-usd prices in USD, m-cny in CNY only, everything
  // else unpriced — the exact cases R5's quota proxy distinguishes.
  catalogPrice: (modelId: string, currency: 'USD' | 'CNY'): { input: number; output: number } | null => {
    if (modelId === 'm-usd') return currency === 'USD' ? { input: 1, output: 2 } : null
    if (modelId === 'm-cny') return currency === 'CNY' ? { input: 7.2, output: 14.4 } : null
    return null
  },
  currencySymbol: (): string => '$',
}))

import { ECONOMY_CNY_PER_USD } from '@infinia/v2-protocol'

import { economyAutoModelId, economyCandidatesOf } from './economy-candidates.js'

const PROVIDER = (overrides: Partial<Provider> = {}): Provider => ({
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'provider',
  presetId: null,
  hasApiKey: true,
  ...overrides,
})

const MODEL = (id: string, providerId: string, overrides: Partial<Model> = {}): Model => ({
  id,
  providerId,
  label: id,
  contextWindow: 128000,
  maxOutput: 16384,
  ...overrides,
})

describe('economyCandidatesOf (specs/economy R5)', () => {
  it('marks loopback providers local and unknown providers free (R5, R10)', () => {
    const providers = [
      PROVIDER({ id: 'p_local', baseUrl: 'http://127.0.0.1:11434/v1' }),
      PROVIDER({ id: 'p_remote', baseUrl: 'https://api.example.com/v1' }),
    ]
    const models = [
      MODEL('m-local', 'p_local'),
      MODEL('m-remote', 'p_remote'),
      MODEL('m-orphan', 'p_gone'),
    ]
    const candidates = economyCandidatesOf(models, providers)
    expect(candidates).toEqual([
      { modelId: 'm-local', billingMode: 'free', local: true },
      { modelId: 'm-remote', billingMode: 'free', local: false },
      { modelId: 'm-orphan', billingMode: 'free', local: false },
    ])
  })

  it('counts Ollama and LM Studio presets as local wherever they are reached (R10)', () => {
    const providers = [
      PROVIDER({ id: 'p_ollama', baseUrl: 'http://192.168.1.20:11434', presetId: 'ollama' }),
      PROVIDER({ id: 'p_lm', baseUrl: 'http://nas.lan:1234', presetId: 'lmstudio' }),
      PROVIDER({ id: 'p_newapi', baseUrl: 'http://nas.lan:3000', presetId: 'new-api' }),
    ]
    const candidates = economyCandidatesOf(
      [MODEL('m-o', 'p_ollama'), MODEL('m-lm', 'p_lm'), MODEL('m-relay', 'p_newapi')],
      providers,
    )
    expect(candidates.map((candidate) => candidate.local)).toEqual([true, true, false])
  })

  it('keeps the first listing of a model id held by several providers', () => {
    const providers = [
      PROVIDER({ id: 'p_first', billingMode: 'api', currency: 'USD' }),
      PROVIDER({ id: 'p_second', billingMode: 'subscription' }),
    ]
    const models = [MODEL('m-dual', 'p_second'), MODEL('m-dual', 'p_first')]
    expect(economyCandidatesOf(models, providers)).toEqual([
      { modelId: 'm-dual', billingMode: 'subscription', quotaProxy: null, local: false },
    ])
  })

  it('carries api pricing and the provider currency only for api providers', () => {
    const provider = PROVIDER({ billingMode: 'api', currency: 'USD' })
    const model = MODEL('m-a', 'p_1', { pricing: { input: 0.1, output: 0.2 } })
    expect(economyCandidatesOf([model], [provider])).toEqual([
      {
        modelId: 'm-a',
        billingMode: 'api',
        currency: 'USD',
        pricing: { input: 0.1, output: 0.2 },
        local: false,
      },
    ])
    // The same saved price on a free provider is not a price fact (R5: the
    // tiers decide, not the legs).
    expect(economyCandidatesOf([model], [PROVIDER()])).toEqual([
      { modelId: 'm-a', billingMode: 'free', local: false },
    ])
  })

  it('proxies a subscription model through the bundled catalog price (R5)', () => {
    const provider = PROVIDER({ billingMode: 'subscription' })
    const models = [MODEL('m-usd', 'p_1'), MODEL('m-cny', 'p_1'), MODEL('m-none', 'p_1')]
    const proxies = economyCandidatesOf(models, [provider]).map((candidate) => ({
      modelId: candidate.modelId,
      quotaProxy: candidate.quotaProxy,
    }))
    // USD catalog price: input + output in USD.
    expect(proxies[0]).toEqual({ modelId: 'm-usd', quotaProxy: 3 })
    // CNY catalog price: folded onto the USD scale by 1 / ECONOMY_CNY_PER_USD.
    expect(proxies[1]?.modelId).toBe('m-cny')
    expect(proxies[1]?.quotaProxy).toBeCloseTo((7.2 + 14.4) * (1 / ECONOMY_CNY_PER_USD), 12)
    // No catalog price in either currency: the proxy is null (sorts last
    // within the tier).
    expect(proxies[2]).toEqual({ modelId: 'm-none', quotaProxy: null })
  })
})

describe('economyAutoModelId (specs/economy R5, R10, E10)', () => {
  const providers = [
    PROVIDER({ id: 'p_local', baseUrl: 'http://127.0.0.1:11434/v1' }),
    PROVIDER({ id: 'p_api', billingMode: 'api', currency: 'USD' }),
  ]
  const models = [
    MODEL('m-local', 'p_local'),
    MODEL('m-api-a', 'p_api', { pricing: { input: 0.1, output: 0.2 } }),
  ]

  it('drops a loopback provider model while the local switch is off (E10)', () => {
    expect(economyAutoModelId(models, providers, false)).toBe('m-api-a')
  })

  it('ranks the free local model first once the local switch is on (E10, R5)', () => {
    expect(economyAutoModelId(models, providers, true)).toBe('m-local')
  })

  it('returns null without any candidate', () => {
    expect(economyAutoModelId([], [], true)).toBeNull()
  })
})
