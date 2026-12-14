import { describe, expect, it } from 'vitest'

import { DEFAULT_CONTEXT_WINDOW, DEFAULT_MAX_OUTPUT, limitsFor, mergeModelOverride, MODEL_CATALOG, MODEL_CATALOG_DEFAULTS } from './catalog.js'
import type { ModelCatalog, ModelLimits } from './catalog.js'

// S-06 E15 + R8: catalog lookups and the conservative defaults (§3.8).
// 2026-12-03 改: the shipped catalog is derived from the bundled
// @cherrystudio/provider-registry data, so exact numbers reflect that
// registry's snapshot (verified against the installed package version).

describe('model catalog', () => {
  it('E15: hit returns the entry values, miss falls back to the defaults', () => {
    const catalog: ModelCatalog = [{ id: 'gpt-4o', contextWindow: 128_000, maxOutput: 16_384 }]
    expect(limitsFor(catalog, 'gpt-4o')).toEqual({ contextWindow: 128_000, maxOutput: 16_384 })
    expect(limitsFor(catalog, 'unknown-model')).toEqual({ contextWindow: 32_768, maxOutput: 4_096 })
    expect(limitsFor([], 'gpt-4o')).toEqual({ contextWindow: DEFAULT_CONTEXT_WINDOW, maxOutput: DEFAULT_MAX_OUTPUT })
  })

  it('derives usable entries from the registry with the §3.8 defaults', () => {
    expect(MODEL_CATALOG_DEFAULTS).toEqual({ contextWindow: 32_768, maxOutput: 4_096 })
    // Models without a usable context window are skipped: every shipped entry
    // carries a positive integer window (the derivation invariant).
    for (const limits of MODEL_CATALOG) {
      expect(Number.isInteger(limits.contextWindow)).toBe(true)
      expect(limits.contextWindow).toBeGreaterThan(0)
      expect(Number.isInteger(limits.maxOutput)).toBe(true)
      expect(limits.maxOutput).toBeGreaterThanOrEqual(0)
    }
    const ids = MODEL_CATALOG.map((limits) => limits.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(MODEL_CATALOG.length).toBeGreaterThan(500)
    // Registry snapshot values (installed @cherrystudio/provider-registry 0.9.0).
    expect(limitsFor(MODEL_CATALOG, 'gpt-4o')).toEqual({ contextWindow: 128_000, maxOutput: 16_384 })
    expect(limitsFor(MODEL_CATALOG, 'claude-sonnet-4-5')).toEqual({ contextWindow: 1_000_000, maxOutput: 64_000 })
    // A registry model without a published output cap gets the conservative cap.
    expect(limitsFor(MODEL_CATALOG, 'qwen-2-5-72b-instruct')).toEqual({ contextWindow: 32_768, maxOutput: 4_096 })
  })

  it('carries the registry reasoning capability as an optional flag (R13 〔2026-12-04 补〕)', () => {
    // A model the registry flags reasoning-capable exposes `reasoning: true`.
    const qvq = MODEL_CATALOG.find((limits) => limits.id === 'qvq-max')
    expect(qvq?.reasoning).toBe(true)
    // Models without a `capabilities` entry carry no flag at all (optional).
    const plain = MODEL_CATALOG.find((limits) => limits.id === 'qwen-2-5-72b-instruct')
    expect(plain?.reasoning).toBeUndefined()
    // The flag is boolean where present, never null.
    for (const limits of MODEL_CATALOG) {
      if (limits.reasoning !== undefined) expect(typeof limits.reasoning).toBe('boolean')
    }
  })
})

describe('mergeModelOverride (S-06 R22〔2026-12-04 补〕, E49)', () => {
  const ENTRY: ModelLimits = { id: 'm-1', contextWindow: 128_000, maxOutput: 16_384, reasoning: true }

  it('E49: a partial override inherits undeclared fields from the catalog entry', () => {
    expect(mergeModelOverride(ENTRY, { contextWindow: 400_000 })).toEqual({
      contextWindow: 400_000,
      maxOutput: 16_384,
      reasoning: true,
    })
    expect(mergeModelOverride(ENTRY, { maxOutput: 8_192, displayName: '模型 X' })).toEqual({
      contextWindow: 128_000,
      maxOutput: 8_192,
      reasoning: true,
    })
  })

  it('E49: an explicit reasoning:false beats a true catalog flag', () => {
    expect(mergeModelOverride(ENTRY, { reasoning: false })).toEqual({
      contextWindow: 128_000,
      maxOutput: 16_384,
      reasoning: false,
    })
    expect(mergeModelOverride(ENTRY, { reasoning: true }).reasoning).toBe(true)
  })

  it('E49: no catalog entry (or no entry flag) falls through to the defaults', () => {
    expect(mergeModelOverride(undefined, undefined)).toEqual({
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxOutput: DEFAULT_MAX_OUTPUT,
      reasoning: false,
    })
    const plain: ModelLimits = { id: 'm-2', contextWindow: 8_000, maxOutput: 2_000 }
    expect(mergeModelOverride(plain, undefined)).toEqual({ contextWindow: 8_000, maxOutput: 2_000, reasoning: false })
    expect(mergeModelOverride(undefined, { maxOutput: 8_192 })).toEqual({
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxOutput: 8_192,
      reasoning: false,
    })
    expect(mergeModelOverride(undefined, { contextWindow: 400_000, reasoning: true })).toEqual({
      contextWindow: 400_000,
      maxOutput: DEFAULT_MAX_OUTPUT,
      reasoning: true,
    })
  })
})
