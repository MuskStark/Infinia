import type { ChatEvent } from '@infinia/v2-protocol'

/**
 * Providers S-06 R19〔2026-12-04 补〕: map the AI SDK's normalized
 * `finish-step` usage onto the protocol usage shape. `inputTokens` stays the
 * vendor's TOTAL prompt tokens (cache tokens already included); the new
 * optional fields are the vendor-reported breakdowns — `cachedInputTokens` =
 * SDK `inputTokenDetails.cacheReadTokens` (the provider-level
 * `inputTokens.cacheRead`), `reasoningTokens` = SDK
 * `outputTokenDetails.reasoningTokens` (`outputTokens.reasoning`), falling
 * back to the SDK's deprecated top-level aliases for older provider adapters.
 *
 * Zero-safe: a breakdown is kept only when reported as a positive safe
 * integer. openai-compatible normalizes "not reported" details to `0`
 * (`prompt_tokens_details` absent → `cached_tokens ?? 0`), so absent, zero,
 * negative, fractional and non-finite values all map to "omitted" — the
 * fields never appear as noise zeros and never carry NaN. Field model follows
 * the ZCode design doc `apps/zcode-cli/docs/design/v2/model/token-usage.md`
 * (Apache-2.0, design reference only; the mapping is written fresh against
 * the SDK's `LanguageModelUsage` and recorded in
 * `third_party/port-manifest.json`).
 */

/** The AI SDK `finish-step` usage (`LanguageModelUsage`, ai@6), structural. */
export interface SdkUsage {
  /** Vendor total input (prompt) tokens, cache tokens included. */
  inputTokens: number | undefined
  inputTokenDetails: {
    noCacheTokens: number | undefined
    cacheReadTokens: number | undefined
    cacheWriteTokens: number | undefined
  }
  /** Vendor total output (completion) tokens. */
  outputTokens: number | undefined
  outputTokenDetails: {
    textTokens: number | undefined
    reasoningTokens: number | undefined
  }
  totalTokens: number | undefined
  /** Deprecated SDK aliases (same values as the detail fields); fallbacks. */
  cachedInputTokens?: number | undefined
  reasoningTokens?: number | undefined
}

/** The protocol `usage` payload (the `UsageSchema` value on the `usage` event). */
type Usage = Extract<ChatEvent, { type: 'usage' }>['usage']

/** A reported breakdown: a positive safe integer; anything else is unreported. */
function reportedCount(...values: readonly (number | undefined)[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
  }
  return undefined
}

/** R19: SDK normalized usage → protocol usage (E41/E42). */
export function mapSdkUsage(usage: SdkUsage): Usage {
  const cachedInputTokens = reportedCount(usage.inputTokenDetails?.cacheReadTokens, usage.cachedInputTokens)
  const reasoningTokens = reportedCount(usage.outputTokenDetails?.reasoningTokens, usage.reasoningTokens)
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  }
}
