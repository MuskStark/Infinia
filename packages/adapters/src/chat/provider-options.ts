import type { ProviderType, ReasoningEffort } from '@infinia/v2-protocol'

/**
 * Reasoning-effort projection (S-06 R20, 2026-12-04 补): the request-level
 * `reasoning.effort` becomes the AI SDK 6 `providerOptions` entry the
 * installed provider package reads. Names verified against the installed
 * SDKs (2026-12-04): `@ai-sdk/openai-compatible` 2.0.58 declares
 * `reasoningEffort` in its chat options (serialized as top-level
 * `reasoning_effort`; the providerOptions namespace is the provider instance
 * `name`), `@ai-sdk/anthropic` 3.0.81 reads `thinking.{type,budgetTokens}`
 * (→ `thinking.{type,budget_tokens}`) and `@ai-sdk/google` 3.0.152 reads
 * `thinkingConfig.thinkingBudget` (→ `generationConfig.thinkingConfig`).
 * Without an effort nothing is produced — the request body stays identical
 * to one without `reasoning`.
 */

/**
 * Structural subset of the SDK's providerOptions map
 * (`ProviderOptions = Record<string, JSONObject>`); values are plain JSON
 * scalars nested at most two levels (a namespace holding option objects).
 */
export type ChatProviderOptionValue = string | number | boolean | { [key: string]: ChatProviderOptionValue | undefined }
export type ChatProviderOptions = Record<string, Record<string, ChatProviderOptionValue>>

/**
 * The openai-compatible provider instance name — doubles as its
 * providerOptions namespace (`providerOptionsName = name` in the SDK).
 */
export const OPENAI_COMPATIBLE_PROVIDER_NAME = 'infinia-openai-compatible'

/** R10: Anthropic requires max_tokens; the §3.8 default caps it. */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 4_096

/**
 * R20: `budget_tokens` per effort — only `medium`/`high` enable thinking
 * (`low`/`minimal` map to an explicit disabled thinking), and the budget is
 * clamped to `maxOutputTokens − 1` (max_tokens must exceed budget_tokens).
 */
function anthropicThinking(
  effort: ReasoningEffort,
  maxOutputTokens: number | undefined,
): Record<string, string | number> {
  if (effort !== 'medium' && effort !== 'high') return { type: 'disabled' }
  const budget = effort === 'medium' ? 8_192 : 32_000
  const maxTokens = maxOutputTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS
  return { type: 'enabled', budgetTokens: Math.min(budget, maxTokens - 1) }
}

/** R20: Gemini receives the effort as a thinkingBudget (0 disables). */
function geminiThinkingBudget(effort: ReasoningEffort): number {
  switch (effort) {
    case 'minimal':
      return 0
    case 'low':
      return 1_024
    case 'high':
      return 24_576
    default:
      return 8_192
  }
}

/** The R20 projection; `undefined` effort (or unknown provider type) adds nothing. */
export function reasoningProviderOptions(
  providerType: ProviderType,
  effort: ReasoningEffort | undefined,
  maxOutputTokens: number | undefined,
): ChatProviderOptions | undefined {
  if (effort === undefined) return undefined
  switch (providerType) {
    case 'openai-compatible':
      return { [OPENAI_COMPATIBLE_PROVIDER_NAME]: { reasoningEffort: effort } }
    case 'anthropic':
      return { anthropic: { thinking: anthropicThinking(effort, maxOutputTokens) } }
    case 'gemini':
      return { google: { thinkingConfig: { thinkingBudget: geminiThinkingBudget(effort) } } }
    default:
      return undefined
  }
}
