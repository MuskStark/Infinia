import { describe, expect, it } from 'vitest'

import { DEFAULT_CONTEXT_SETTINGS } from '@infinia/v2-protocol'

import { compactionThreshold } from './budget.js'
import { DEFAULT_CONTEXT_POLICY, autoCompactionOn, contextPolicyOf, retainedCountOf } from './policy.js'

/**
 * The configurable policy (specs/context R25/R27, E29/E33; settings group
 * `context` = specs/settings R35): derivation from the settings document,
 * the boundary clamps, and the default-policy parity.
 */

describe('contextPolicyOf (specs/context R25, E33)', () => {
  it('maps the settings group onto the policy fields', () => {
    expect(
      contextPolicyOf({
        maxMessages: 12,
        enabled: false,
        truncateThreshold: 30_000,
        compressEnabled: false,
        compressThreshold: 60,
        compressModel: 'cheap-x',
      }),
    ).toEqual({
      enabled: false,
      compressEnabled: false,
      compressThresholdPercent: 60,
      maxMessages: 12,
      truncateThreshold: 30_000,
    })
  })

  it('E33: clamps stored out-of-range values to the boundaries', () => {
    const policy = contextPolicyOf({
      maxMessages: 0,
      enabled: true,
      truncateThreshold: 100,
      compressEnabled: true,
      compressThreshold: 5,
      compressModel: null,
    })
    expect(policy.compressThresholdPercent).toBe(20)
    expect(policy.truncateThreshold).toBe(2_000)
    expect(policy.maxMessages).toBe(1)
    expect(contextPolicyOf({ ...DEFAULT_CONTEXT_SETTINGS, compressThreshold: 500 }).compressThresholdPercent).toBe(100)
  })

  it('the upstream defaults derive to the default policy', () => {
    expect(contextPolicyOf(DEFAULT_CONTEXT_SETTINGS)).toEqual(DEFAULT_CONTEXT_POLICY)
  })
})

describe('retainedCountOf / autoCompactionOn (R6/R5b)', () => {
  it('null window reads as the default retention of 4', () => {
    expect(retainedCountOf(DEFAULT_CONTEXT_POLICY)).toBe(4)
    expect(retainedCountOf({ ...DEFAULT_CONTEXT_POLICY, maxMessages: 10 })).toBe(10)
    expect(retainedCountOf({ ...DEFAULT_CONTEXT_POLICY, maxMessages: 1 })).toBe(1)
  })

  it('full compaction requires both switches on', () => {
    expect(autoCompactionOn(DEFAULT_CONTEXT_POLICY)).toBe(true)
    expect(autoCompactionOn({ ...DEFAULT_CONTEXT_POLICY, enabled: false })).toBe(false)
    expect(autoCompactionOn({ ...DEFAULT_CONTEXT_POLICY, compressEnabled: false })).toBe(false)
  })
})

describe('compactionThreshold percent (R5, E29)', () => {
  it('E29: percent 60 → ceil(budget × 60 / 100)', () => {
    expect(compactionThreshold(500, 60)).toBe(300)
    expect(compactionThreshold(299, 60)).toBe(180)
  })

  it('E4/E5 parity: the default 80 reproduces the spec numbers exactly', () => {
    expect(compactionThreshold(28_672)).toBe(22_938)
    expect(compactionThreshold(122_880)).toBe(98_304)
    expect(compactionThreshold(500)).toBe(400)
  })
})
