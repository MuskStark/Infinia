import type { ChatPort } from '@infinia/v2-protocol'

import type { ModelCatalog } from '../context/index.js'
import type { ContextPolicy } from '../context/policy.js'
import type { ResolvedModel } from '../turn/index.js'

import { effectiveModel } from './session-wiring.js'
import type { SessionServiceOptions } from './session-wiring.js'
import type { SessionState } from './state.js'

/**
 * The context-policy seam of the session service (specs/context R25/R27,
 * card 上下文设置接线〔2026-12-13 补〕): the composition root keeps these two
 * live closures fresh from the settings document; the core only calls them.
 * Split out of `session-wiring.ts` for the 500-line rule.
 */

/** The context-policy options of `SessionServiceOptions` (this file owns them). */
export interface ContextPolicyOptions {
  /**
   * R25: the live read of the settings `context` group as a core
   * {@link ContextPolicy}. Consulted once per turn start (with the model
   * resolution), so a settings change applies from the next turn; per tool
   * call for the tool-output budget. Absent → the default policy.
   */
  contextPolicy?: (() => ContextPolicy | undefined) | undefined
  /**
   * R27: resolves the configured compression model's chat port before each
   * compaction's summary request; `null` (unset / unresolvable model) =
   * the session's own port ("follow current model").
   */
  compactionChat?: (() => Promise<ChatPort | null>) | undefined
}

/**
 * R25: the per-turn model facts with the context policy attached — the
 * policy is resolved at TURN START (a mid-turn settings change waits for
 * the next turn, like the reasoning effort). `null` = no model (R3).
 */
export function resolveTurnModel(
  options: SessionServiceOptions,
  catalog: ModelCatalog,
  state: Pick<SessionState, 'model'>,
): ResolvedModel | null {
  const model = effectiveModel(options, catalog, state)
  if (model === null) return null
  const policy = options.contextPolicy?.()
  return policy === undefined ? model : { ...model, policy }
}

/** R25: the tool-output budget of the live policy (`undefined` = default). */
export function policyBudgetOption(options: SessionServiceOptions): { resultBudgetBytes: number } | Record<string, never> {
  const threshold = options.contextPolicy?.()?.truncateThreshold
  return threshold === undefined ? {} : { resultBudgetBytes: threshold }
}
