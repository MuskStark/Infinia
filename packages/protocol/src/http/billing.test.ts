import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  CostAmountSchema,
  CreateProviderBodySchema,
  ModelOverrideSchema,
  ModelSchema,
  ProviderSchema,
  UpdateProviderBodySchema,
  costOf,
} from './provider.js'
import { UsageDaySchema, UsageModelUsageSchema, UsageSummarySchema } from './usage.js'
import { DEFAULT_MODEL_ROLES, ModelRolesSchema, parseModelRoles } from './settings.js'
import { CreateSessionBodySchema, SessionSchema, UpdateSessionBodySchema } from './session.js'

const MIN_PROVIDER = {
  id: 'p_1',
  providerType: 'openai-compatible',
  name: 'P',
  hasApiKey: true,
} as const

describe('S-06 R29 billing mode and currency (E69)', () => {
  it('a legacy record reads as free with no currency', () => {
    const parsed = ProviderSchema.parse(MIN_PROVIDER)
    expect(parsed.billingMode).toBeUndefined()
    expect(parsed.currency).toBeUndefined()
  })

  it('accepts a mode with its currency and rejects foreign values', () => {
    expect(UpdateProviderBodySchema.parse({ billingMode: 'api', currency: 'CNY' })).toEqual({
      billingMode: 'api',
      currency: 'CNY',
    })
    expect(CreateProviderBodySchema.safeParse({ ...MIN_PROVIDER, apiKey: 'k', billingMode: 'payg' }).success).toBe(false)
    expect(UpdateProviderBodySchema.safeParse({ billingMode: 'api', currency: 'EUR' }).success).toBe(false)
  })
})

describe('S-06 R29 per-model pricing (E70)', () => {
  it('stores both non-negative legs and surfaces them on the view', () => {
    expect(ModelOverrideSchema.parse({ pricing: { input: 0.5, output: 1.5 } })).toEqual({
      pricing: { input: 0.5, output: 1.5 },
    })
    const view = ModelSchema.parse({
      id: 'm-a',
      providerId: 'p_1',
      label: 'm-a',
      contextWindow: 32768,
      maxOutput: 4096,
      pricing: { input: 0, output: 0 },
    })
    expect(view.pricing).toEqual({ input: 0, output: 0 })
  })

  it.each([
    [{ input: -1, output: 2 }],
    [{ input: 0.5 }],
    [{ input: '1', output: 2 }],
    [{ input: 0.5, output: Number.NaN }],
    [{ input: 0.5, output: 2, surprise: 1 }],
  ])('rejects %j', (pricing) => {
    expect(ModelOverrideSchema.safeParse({ pricing }).success).toBe(false)
  })
})

describe('S-06 R29 costOf (E71)', () => {
  it('prices totals only — cached tokens are not priced apart', () => {
    expect(costOf({ inputTokens: 1_500_000, outputTokens: 250_000 }, { input: 2, output: 8 }, 'CNY')).toEqual({
      amount: 5,
      currency: 'CNY',
    })
  })

  it('rounds to six decimals without float tails', () => {
    expect(costOf({ inputTokens: 333, outputTokens: 0 }, { input: 3, output: 0 }, 'USD').amount).toBe(0.000999)
    expect(costOf({ inputTokens: 1, outputTokens: 1 }, { input: 0.15, output: 0.6 }, 'USD').amount).toBe(0.000001)
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 2_000_000 }, { input: 0.1, output: 0.2 }, 'USD').amount).toBe(0.5)
    expect(CostAmountSchema.safeParse(costOf({ inputTokens: 0, outputTokens: 0 }, { input: 2, output: 8 }, 'CNY')).success).toBe(true)
  })
})

describe('S-15 R52 usage resources carry cost (E60)', () => {
  const tokens = { inputTokens: 10, outputTokens: 5, requests: 1 }

  it('parses without cost fields and with them', () => {
    expect(UsageModelUsageSchema.parse({ modelId: 'm-a', ...tokens })).not.toHaveProperty('cost')
    expect(UsageDaySchema.parse({ date: '2026-12-26', ...tokens, turns: 1 })).not.toHaveProperty('unpriced')
    expect(
      UsageSummarySchema.parse({
        days: [{ date: '2026-12-26', ...tokens, turns: 1, costs: [{ amount: 5, currency: 'CNY' }], unpriced: { ...tokens } }],
        models: [{ modelId: 'm-a', ...tokens, cost: { amount: 5, currency: 'CNY' } }],
        runs: { inputTokens: 0, outputTokens: 0, requests: 0 },
        costs: [{ amount: 5, currency: 'CNY' }],
        unpriced: { inputTokens: 0, outputTokens: 0, requests: 0 },
      }).costs,
    ).toEqual([{ amount: 5, currency: 'CNY' }])
  })
})

describe('specs/session R27 subagentModel (E27)', () => {
  it('accepts a pin, a null and rejects junk in both bodies', () => {
    expect(UpdateSessionBodySchema.parse({ subagentModel: 'm-b' })).toEqual({ subagentModel: 'm-b' })
    expect(CreateSessionBodySchema.parse({ subagentModel: null })).toEqual({ subagentModel: null })
    expect(UpdateSessionBodySchema.safeParse({ subagentModel: 42 }).success).toBe(false)
    expect(UpdateSessionBodySchema.safeParse({ subagentModel: '' }).success).toBe(false)
  })

  it('is optional on the resource', () => {
    const base = {
      id: 's_1',
      title: '',
      model: null,
      sandbox: 'read-only',
      approvalPolicy: 'on-request',
      pinned: false,
      archived: false,
      status: 'idle',
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
      projectId: null,
    }
    expect(SessionSchema.parse(base)).not.toHaveProperty('subagentModel')
    expect(SessionSchema.parse({ ...base, subagentModel: 'm-b' }).subagentModel).toBe('m-b')
  })
})

describe('specs/settings R44 subagentModelId (E44)', () => {
  it('defaults the new role over a stored group that lacks it', () => {
    const legacy = z.record(z.string(), z.unknown()).parse({ quickModelId: 'm-q', translateModelId: null })
    expect(parseModelRoles(legacy)).toEqual({
      quickModelId: 'm-q',
      translateModelId: null,
      subagentModelId: null,
      economyLocalModels: false,
    })
    expect(parseModelRoles(undefined)).toEqual(DEFAULT_MODEL_ROLES)
    expect(ModelRolesSchema.safeParse({ quickModelId: null, translateModelId: null }).success).toBe(false)
  })
})

describe('specs/economy R1/R10 economy field and local-model role (E1, E2, E10)', () => {
  it('accepts a boolean in both bodies and rejects anything else', () => {
    expect(UpdateSessionBodySchema.parse({ economy: true })).toEqual({ economy: true })
    expect(CreateSessionBodySchema.parse({ economy: false })).toEqual({ economy: false })
    expect(UpdateSessionBodySchema.safeParse({ economy: null }).success).toBe(false)
    expect(UpdateSessionBodySchema.safeParse({ economy: 'true' }).success).toBe(false)
    expect(UpdateSessionBodySchema.safeParse({ economy: 0 }).success).toBe(false)
  })

  it('is optional on the resource', () => {
    const base = {
      id: 's_1',
      title: '',
      model: null,
      sandbox: 'read-only',
      approvalPolicy: 'on-request',
      pinned: false,
      archived: false,
      status: 'idle',
      createdAt: '2026-12-27T00:00:00.000Z',
      updatedAt: '2026-12-27T00:00:00.000Z',
      projectId: null,
    }
    expect(SessionSchema.parse(base)).not.toHaveProperty('economy')
    expect(SessionSchema.parse({ ...base, economy: true }).economy).toBe(true)
    expect(SessionSchema.safeParse({ ...base, economy: 'yes' }).success).toBe(false)
  })

  it('defaults the local-model switch to false over a stored group that lacks it', () => {
    const legacy = z.record(z.string(), z.unknown()).parse({ quickModelId: 'm-q', translateModelId: null, subagentModelId: null })
    expect(parseModelRoles(legacy)).toEqual({
      quickModelId: 'm-q',
      translateModelId: null,
      subagentModelId: null,
      economyLocalModels: false,
    })
    expect(ModelRolesSchema.safeParse({ quickModelId: null, translateModelId: null, subagentModelId: null }).success).toBe(false)
    expect(
      ModelRolesSchema.safeParse({ quickModelId: null, translateModelId: null, subagentModelId: null, economyLocalModels: 'yes' }).success,
    ).toBe(false)
  })
})
