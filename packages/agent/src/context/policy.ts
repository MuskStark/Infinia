import type { ContextSettings } from '@infinia/v2-protocol'

import { RETAINED_MESSAGE_COUNT } from './budget.js'

/**
 * The configurable compaction policy (specs/context R25〔2026-12-13 补〕; the
 * behaviour switches of R5b, R6/R6b and R12): a read-only value the
 * composition root derives from the settings document and injects into the
 * turn machine. The core never reads the settings document — absent fields
 * and an absent policy resolve to {@link DEFAULT_CONTEXT_POLICY}, which
 * reproduces the pre-configuration behaviour byte for byte.
 */

/** R5b/R6/R6b/R12 policy values in force for one turn (or one tool call). */
export interface ContextPolicy {
  /** R5b master switch: off = nothing is managed, over-window requests fail. */
  readonly enabled: boolean
  /** R5b auto-compaction switch: off = no summaries, microcompact only. */
  readonly compressEnabled: boolean
  /** R5 trigger percent of the budget; integer 20..100 (default 80). */
  readonly compressThresholdPercent: number
  /** R6 retention count and R6b window; `null` = default 4, no window. */
  readonly maxMessages: number | null
  /** R12 trim / R22 fallback tool-output budget, UTF-8 bytes (default 50_000). */
  readonly truncateThreshold: number
}

/** The pre-configuration behaviour (specs/context R25). */
export const DEFAULT_CONTEXT_POLICY: ContextPolicy = {
  enabled: true,
  compressEnabled: true,
  compressThresholdPercent: 80,
  maxMessages: null,
  truncateThreshold: 50_000,
}

/** The retained count in force (R6): the configured window, else the default 4. */
export function retainedCountOf(policy: ContextPolicy): number {
  return policy.maxMessages ?? RETAINED_MESSAGE_COUNT
}

/** R5b: full compaction (proactive and reactive) runs only with both switches on. */
export function autoCompactionOn(policy: ContextPolicy): boolean {
  return policy.enabled && policy.compressEnabled
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * R25/E33: derive the policy from the settings group. The settings schema
 * already validates types and ranges (specs/settings R35 — out of range is a
 * 400 there), so this is a belt-and-braces clamp for a stored out-of-range
 * document: percent → [20,100], threshold → ≥2000, window → ≥1.
 */
export function contextPolicyOf(settings: ContextSettings): ContextPolicy {
  return {
    enabled: settings.enabled,
    compressEnabled: settings.compressEnabled,
    compressThresholdPercent: clamp(settings.compressThreshold, 20, 100),
    maxMessages: settings.maxMessages === null ? null : Math.max(1, settings.maxMessages),
    truncateThreshold: Math.max(2_000, settings.truncateThreshold),
  }
}
