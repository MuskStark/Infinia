/**
 * Budget arithmetic (S-05 R3–R5, R11): where the context window and output
 * cap come from, what is left for input, when compaction triggers, and the
 * compaction policy constants (〔2026-12-13 修订〕the configurable defaults —
 * settings group `context`, specs/settings R35; specs/context R25).
 */

import type { ModelKind } from '@infinia/v2-protocol'

/**
 * Narrow model-limits input injected by the caller (S-05: "ModelCatalog 来自
 * S-06 的目录，核心层只读注入的快照，不加载文件"). S-06 does not exist yet,
 * so this card defines the entry shape itself; the composition root passes a
 * catalog snapshot built from the (future) model catalog.
 */
export interface ModelLimits {
  readonly id: string
  readonly contextWindow: number
  readonly maxOutput: number
  /**
   * R13 〔2026-12-04 补〕: the bundled catalog flags reasoning-capable models.
   * Optional and additive — the S-05 shape is unaffected (the adapters' richer
   * entries stay structurally compatible); absent = not declared.
   */
  readonly reasoning?: boolean
  /**
   * S-06 R25 〔2026-12-04 补〕: the coarse kind layer of the effective-kind
   * chain (override ?? catalog kind ?? chat). Optional and additive like
   * `reasoning`; absent = the catalog declares no kind (→ `chat`).
   */
  readonly kind?: ModelKind
}

/** Read-only catalog snapshot. */
export type ModelCatalog = readonly ModelLimits[]

/** §3.8 defaults for models missing from the catalog. */
export const DEFAULT_CONTEXT_WINDOW = 32_768
export const DEFAULT_MAX_OUTPUT = 4_096

/**
 * Compaction policy defaults (S-05 R5, R6). 〔2026-12-13 修订〕the policy is
 * configurable (settings group `context`, specs/settings R35; specs/context
 * R25) — these are the defaults an absent policy resolves to, and they
 * reproduce the pre-configuration behaviour exactly.
 */
export const DEFAULT_COMPACT_THRESHOLD_PERCENT = 80
export const COMPACTION_THRESHOLD_RATIO = 0.8
export const RETAINED_MESSAGE_COUNT = 4

/**
 * R3: catalog entry values for the model, or the §3.8 defaults when the id is
 * null or unknown.
 */
export function contextOf(
  modelId: string | null,
  catalog: ModelCatalog,
): { contextWindow: number; maxOutput: number } {
  if (modelId !== null) {
    const entry = catalog.find((limits) => limits.id === modelId)
    if (entry !== undefined) {
      return { contextWindow: entry.contextWindow, maxOutput: entry.maxOutput }
    }
  }
  return { contextWindow: DEFAULT_CONTEXT_WINDOW, maxOutput: DEFAULT_MAX_OUTPUT }
}

/** R4: the output reserve never participates in the input budget. */
export function budgetOf(limits: { contextWindow: number; maxOutput: number }): number {
  return limits.contextWindow - limits.maxOutput
}

/**
 * R5〔2026-12-13 修订〕: `ceil(budget × percent / 100)`; the percent is the
 * configurable trigger (specs/context R5, default 80). Integer arithmetic —
 * `(budget × percent) / 100`, never `budget × (percent / 100)` — because the
 * binary float 0.8 is inexact: `Math.ceil(122_880 × 0.8)` would yield 98_305
 * instead of the spec's 98_304 (E5).
 */
export function compactionThreshold(
  budget: number,
  percent: number = DEFAULT_COMPACT_THRESHOLD_PERCENT,
): number {
  return Math.ceil((budget * percent) / 100)
}

/** R5: compaction triggers once the estimate reaches the threshold. */
export function shouldCompact(
  estimate: number,
  budget: number,
  percent: number = DEFAULT_COMPACT_THRESHOLD_PERCENT,
): boolean {
  return estimate >= compactionThreshold(budget, percent)
}

/** Decision at the R5 checkpoint, from the state machine (§状态机). */
export type ContextDecision = 'ok' | 'compact' | 'overflow'

/**
 * `ok` = assemble the request as usual; `compact` = above threshold with
 * foldable messages, run compaction; `overflow` = above threshold with
 * nothing foldable → `turn.failed` `CONTEXT_OVERFLOW` (R11).
 */
export function decideContext(
  estimate: number,
  budget: number,
  foldableCount: number,
  percent: number = DEFAULT_COMPACT_THRESHOLD_PERCENT,
): ContextDecision {
  if (!shouldCompact(estimate, budget, percent)) return 'ok'
  return foldableCount > 0 ? 'compact' : 'overflow'
}

/** R11: after compaction the estimate must land strictly below the budget. */
export function exceedsBudget(estimate: number, budget: number): boolean {
  return estimate >= budget
}
