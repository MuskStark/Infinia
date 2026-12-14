import { estimateTokens } from './estimate.js'

/**
 * R14 usage reporting (S-05): one `usage.updated` payload per model call.
 * Upstream-reported token counts win; where the upstream does not report, R1
 * estimates the request/response texts. `turn.completed` usage accumulates
 * the calls of the turn (E14).
 * 〔providers S-06 R19, 2026-12-04 补〕: the vendor-reported cache-read and
 * reasoning breakdowns ride along as optional fields — used when the upstream
 * reported them, omitted otherwise, and summed only over the values that are
 * defined (stay absent when no round reports them).
 */

/**
 * The protocol `UsageSchema` shape (`turn.completed` usage). The protocol
 * package exports the schema only, so the shape is restated here structurally.
 */
export interface UsageSnapshot {
  inputTokens: number
  outputTokens: number
  /** Vendor-reported cache-hit input tokens (breakdown of `inputTokens`). */
  cachedInputTokens?: number | undefined
  /** Vendor-reported reasoning output tokens (breakdown of `outputTokens`). */
  reasoningTokens?: number | undefined
}

/** The `usage.updated` payload shape: usage plus the R3 context window. */
export interface UsageUpdate extends UsageSnapshot {
  contextWindow: number
}

export interface UsageUpdatedInput {
  /** Upstream-reported counts; each field is used when present. */
  upstream?: Partial<UsageSnapshot> | undefined
  /** Request text, estimated per R1 when `upstream.inputTokens` is absent. */
  requestText: string
  /** Response text, estimated per R1 when `upstream.outputTokens` is absent. */
  responseText: string
  /** R3 value for the model in use. */
  contextWindow: number
}

export function usageUpdated(input: UsageUpdatedInput): UsageUpdate {
  return {
    inputTokens: input.upstream?.inputTokens ?? estimateTokens(input.requestText),
    outputTokens: input.upstream?.outputTokens ?? estimateTokens(input.responseText),
    contextWindow: input.contextWindow,
    ...(input.upstream?.cachedInputTokens !== undefined ? { cachedInputTokens: input.upstream.cachedInputTokens } : {}),
    ...(input.upstream?.reasoningTokens !== undefined ? { reasoningTokens: input.upstream.reasoningTokens } : {}),
  }
}

/** E14: accumulate the per-call usages of a turn into `turn.completed` usage. */
export function sumUsage(parts: readonly UsageSnapshot[]): UsageSnapshot {
  let inputTokens = 0
  let outputTokens = 0
  let cachedInputTokens: number | undefined
  let reasoningTokens: number | undefined
  for (const part of parts) {
    inputTokens += part.inputTokens
    outputTokens += part.outputTokens
    if (part.cachedInputTokens !== undefined) {
      cachedInputTokens = (cachedInputTokens ?? 0) + part.cachedInputTokens
    }
    if (part.reasoningTokens !== undefined) {
      reasoningTokens = (reasoningTokens ?? 0) + part.reasoningTokens
    }
  }
  return {
    inputTokens,
    outputTokens,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  }
}
