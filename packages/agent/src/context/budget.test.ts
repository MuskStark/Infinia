import { describe, expect, it } from 'vitest'

import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT,
  budgetOf,
  compactionThreshold,
  contextOf,
  decideContext,
  exceedsBudget,
  shouldCompact,
} from './budget.js'
import type { ModelCatalog } from './budget.js'

const CATALOG: ModelCatalog = [{ id: 'm1', contextWindow: 131_072, maxOutput: 8_192 }]

describe('contextOf', () => {
  it('E4: unknown model falls back to the catalog defaults', () => {
    expect(contextOf('unknown-model', CATALOG)).toEqual({
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxOutput: DEFAULT_MAX_OUTPUT,
    })
  })

  it('E4: null model falls back to the catalog defaults', () => {
    expect(contextOf(null, CATALOG)).toEqual({ contextWindow: 32_768, maxOutput: 4_096 })
  })

  it('E4: default budget 28672 and threshold 22938', () => {
    const budget = budgetOf(contextOf('unknown-model', CATALOG))
    expect(budget).toBe(28_672)
    expect(compactionThreshold(budget)).toBe(22_938)
  })

  it('E5: catalog hit returns the entry values', () => {
    expect(contextOf('m1', CATALOG)).toEqual({ contextWindow: 131_072, maxOutput: 8_192 })
    const budget = budgetOf(contextOf('m1', CATALOG))
    expect(budget).toBe(122_880)
    expect(compactionThreshold(budget)).toBe(98_304)
  })
})

describe('shouldCompact', () => {
  // E6/E7: threshold is `estimate >= ceil(budget * 0.8)`.
  it('does not trigger below the threshold (E7)', () => {
    expect(shouldCompact(98_303, 122_880)).toBe(false)
  })

  it('triggers at the threshold (E6)', () => {
    expect(shouldCompact(98_304, 122_880)).toBe(true)
  })

  it('uses the default-context threshold too', () => {
    expect(shouldCompact(22_937, 28_672)).toBe(false)
    expect(shouldCompact(22_938, 28_672)).toBe(true)
  })
})

describe('decideContext', () => {
  it('compacts when above threshold with foldable messages (E6)', () => {
    expect(decideContext(100_000, 122_880, 26)).toBe('compact')
  })

  it('overflows when above threshold with nothing foldable (E12)', () => {
    expect(decideContext(100_000, 122_880, 0)).toBe('overflow')
  })

  it('is ok below the threshold (E7)', () => {
    expect(decideContext(98_303, 122_880, 26)).toBe('ok')
  })
})

describe('exceedsBudget', () => {
  // R11: post-compaction the estimate must land strictly below the budget.
  it('flags an estimate at or above the budget', () => {
    expect(exceedsBudget(122_880, 122_880)).toBe(true)
    expect(exceedsBudget(122_881, 122_880)).toBe(true)
    expect(exceedsBudget(122_879, 122_880)).toBe(false)
  })
})
