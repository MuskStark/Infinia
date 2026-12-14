import { describe, expect, it } from 'vitest'

import { mapSdkUsage, type SdkUsage } from './usage-map.js'

// Providers S-06 R19 (2026-12-04 补): the SDK `finish-step` usage maps onto the
// protocol usage — `inputTokens`/`outputTokens` stay the vendor totals, the
// cache-read and reasoning breakdowns appear only when the vendor reported
// them (positive counts; SDK-synthesized zeros, negatives and non-finite
// values all mean "not reported") and are never NaN.

/** A `LanguageModelUsage` as the AI SDK's `asLanguageModelUsage` emits it. */
function sdkUsage(overrides: Partial<SdkUsage> = {}): SdkUsage {
  return {
    inputTokens: undefined,
    inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
    outputTokens: undefined,
    outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
    totalTokens: undefined,
    ...overrides,
  }
}

describe('mapSdkUsage (S-06 R19)', () => {
  it('E41: maps the cache-read and reasoning breakdowns, totals unchanged', () => {
    expect(
      mapSdkUsage(
        sdkUsage({
          inputTokens: 25,
          inputTokenDetails: { noCacheTokens: 5, cacheReadTokens: 20, cacheWriteTokens: 0 },
          outputTokens: 89,
          outputTokenDetails: { textTokens: 49, reasoningTokens: 40 },
          totalTokens: 114,
        }),
      ),
    ).toEqual({ inputTokens: 25, outputTokens: 89, cachedInputTokens: 20, reasoningTokens: 40 })
  })

  it('E42: omits the breakdowns when the vendor did not report them', () => {
    // openai-compatible normalizes absent details to 0 (prompt_tokens_details
    // absent → cacheReadTokens 0); the mapping must not emit zero fields.
    expect(
      mapSdkUsage(
        sdkUsage({
          inputTokens: 9,
          inputTokenDetails: { noCacheTokens: 9, cacheReadTokens: 0, cacheWriteTokens: 0 },
          outputTokens: 2,
          outputTokenDetails: { textTokens: 2, reasoningTokens: 0 },
          totalTokens: 11,
        }),
      ),
    ).toEqual({ inputTokens: 9, outputTokens: 2 })
  })

  it('falls back to the deprecated top-level SDK aliases', () => {
    expect(
      mapSdkUsage(
        sdkUsage({
          inputTokens: 30,
          outputTokens: 10,
          cachedInputTokens: 12,
          reasoningTokens: 5,
        }),
      ),
    ).toEqual({ inputTokens: 30, outputTokens: 10, cachedInputTokens: 12, reasoningTokens: 5 })
  })

  it('never lets NaN, Infinity, negatives or fractions into the breakdowns', () => {
    const mapped = mapSdkUsage(
      sdkUsage({
        inputTokens: 7,
        outputTokens: 3,
        inputTokenDetails: { noCacheTokens: NaN, cacheReadTokens: NaN, cacheWriteTokens: Infinity },
        outputTokenDetails: { textTokens: NaN, reasoningTokens: Number.POSITIVE_INFINITY },
        totalTokens: 10,
      }),
    )
    expect(mapped).toEqual({ inputTokens: 7, outputTokens: 3 })
    expect(JSON.stringify(mapped)).not.toContain('null')
    expect(
      mapSdkUsage(
        sdkUsage({
          inputTokens: 7,
          outputTokens: 3,
          inputTokenDetails: { noCacheTokens: 7, cacheReadTokens: -3, cacheWriteTokens: 0 },
          outputTokenDetails: { textTokens: 2.5, reasoningTokens: 0.5 },
          totalTokens: 10,
        }),
      ),
    ).toEqual({ inputTokens: 7, outputTokens: 3 })
  })
})
