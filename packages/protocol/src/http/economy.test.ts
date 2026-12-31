import { describe, expect, it } from 'vitest'

import { economyModelId, economyOrder, isLocalProvider, isLoopbackBaseUrl, type EconomyCandidate } from './economy.js'

const OFF = { includeLocal: false }
const ON = { includeLocal: true }

/** The E4 table: one candidate per tier, plus the two unranked kinds. */
const table: EconomyCandidate[] = [
  { modelId: 'm-api-b', billingMode: 'api', currency: 'CNY', pricing: { input: 2, output: 8 } },
  { modelId: 'm-api-a', billingMode: 'api', currency: 'USD', pricing: { input: 0.1, output: 0.2 } },
  { modelId: 'm-api-none', billingMode: 'api', pricing: { input: 9, output: 9 } },
  { modelId: 'm-sub-y', billingMode: 'subscription', quotaProxy: 3 },
  { modelId: 'm-sub-x', billingMode: 'subscription', quotaProxy: 0.5 },
  { modelId: 'm-sub-none', billingMode: 'subscription' },
  { modelId: 'm-free', billingMode: 'free' },
]

describe('specs/economy R5 economy order (E4)', () => {
  it('orders free, subscription by proxy, api priced, api unpriced', () => {
    const ids = economyOrder(table, OFF).map((candidate) => candidate.modelId)
    expect(ids).toEqual(['m-free', 'm-sub-x', 'm-sub-y', 'm-sub-none', 'm-api-a', 'm-api-b', 'm-api-none'])
    expect(economyModelId(table, OFF)).toBe('m-free')
  })

  it('breaks equal keys by model id and is stable across calls', () => {
    const tied: EconomyCandidate[] = [
      { modelId: 'm-z', billingMode: 'api', currency: 'USD', pricing: { input: 0.1, output: 0.2 } },
      { modelId: 'm-a', billingMode: 'api', currency: 'USD', pricing: { input: 0.2, output: 0.1 } },
    ]
    expect(economyOrder(tied, OFF).map((candidate) => candidate.modelId)).toEqual(['m-a', 'm-z'])
    expect(economyOrder(tied, OFF).map((candidate) => candidate.modelId)).toEqual(['m-a', 'm-z'])
  })

  it('returns nothing for no candidates', () => {
    expect(economyOrder([], OFF)).toEqual([])
    expect(economyModelId([], OFF)).toBeNull()
  })

  it('does not mutate its input', () => {
    const copy = [...table]
    economyOrder(table, OFF)
    expect(table).toEqual(copy)
  })
})

describe('specs/economy R10 local models (E10)', () => {
  const local: EconomyCandidate = { modelId: 'm-local', billingMode: 'free', local: true }
  const api: EconomyCandidate = { modelId: 'm-api-a', billingMode: 'api', currency: 'USD', pricing: { input: 0.1, output: 0.2 } }

  it('drops local models while the switch is off', () => {
    expect(economyOrder([local, api], OFF).map((candidate) => candidate.modelId)).toEqual(['m-api-a'])
    expect(economyModelId([local, api], OFF)).toBe('m-api-a')
  })

  it('ranks local models first while the switch is on', () => {
    expect(economyOrder([api, local], ON).map((candidate) => candidate.modelId)).toEqual(['m-local', 'm-api-a'])
  })

  it('tells a loopback base URL from any other', () => {
    expect(isLoopbackBaseUrl('http://localhost:1234')).toBe(true)
    expect(isLoopbackBaseUrl('http://[::1]:8080')).toBe(true)
    expect(isLoopbackBaseUrl('http://127.0.0.1:11434/v1')).toBe(true)
    expect(isLoopbackBaseUrl('http://0.0.0.0/v1')).toBe(true)
    expect(isLoopbackBaseUrl('https://api.example.com/v1')).toBe(false)
    expect(isLoopbackBaseUrl('not a url')).toBe(false)
    expect(isLoopbackBaseUrl(undefined)).toBe(false)
  })

  it('counts Ollama and LM Studio presets as local wherever they run', () => {
    expect(isLocalProvider('ollama', 'http://192.168.1.20:11434')).toBe(true)
    expect(isLocalProvider('lmstudio', 'http://nas.lan:1234')).toBe(true)
    expect(isLocalProvider('deepseek', 'https://api.deepseek.com')).toBe(false)
    expect(isLocalProvider(null, 'http://127.0.0.1:11434')).toBe(true)
    expect(isLocalProvider(undefined, 'https://api.example.com/v1')).toBe(false)
  })
})
