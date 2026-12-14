import type { ChatMessage, ChatPort, ChatTool } from '@infinia/v2-protocol'

import { RETAINED_MESSAGE_COUNT, budgetOf, compactionThreshold, exceedsBudget } from './budget.js'
import { compact } from './compact.js'
import { ContextError } from './context-error.js'
import { estimateContext } from './estimate.js'
import { microcompactToolResults } from './microcompact.js'
import { autoCompactionOn, retainedCountOf } from './policy.js'
import { DEFAULT_CONTEXT_POLICY, type ContextPolicy } from './policy.js'
import { withSummaryMessage } from './summary.js'

/**
 * The R5 compaction checkpoint as one closed loop (S-05 R15–R19, 〔2026-12-03
 * 补〕): evaluated before every model-request assembly inside the turn
 * machine. Split in two so the machine can keep its synchronous frame
 * timing on the common `ok` path: `planContextCheckpoint` is the pure,
 * synchronous decision; `applyContextCompaction` performs the summary
 * request, working-set replacement and post-compaction overflow check.
 * Pure with respect to the session log — the caller publishes
 * `context.compacted` and owns the history array. 〔2026-12-13 修订〕the
 * checkpoint is policy-driven (specs/context R5b/R6/R6b/R25): an absent
 * policy behaves exactly like the default one.
 */

/** Inputs of the synchronous decision: the live working set plus model facts. */
export interface CheckpointScanInput {
  /** The working set as it stands (the turn's own user message included). */
  history: readonly ChatMessage[]
  /** Tool definitions — part of the R5 estimate alongside the messages. */
  tools: readonly ChatTool[]
  contextWindow: number
  maxOutput: number
  /** R25: the injected policy; absent → the default (pre-configuration) one. */
  policy?: ContextPolicy | undefined
}

/**
 * What the machine must do before assembling the next request. R24
 * 〔2026-12-04 补〕: when the plan says `ok` (or `compact`) and `history` is
 * present, the machine adopts that microcompacted working set first —
 * `kind: 'micro'` marks the `ok` adoption as a tool-result clearing (no
 * summary request, no `context.compacted`).
 */
export type CheckpointPlan =
  | { action: 'ok'; history?: readonly ChatMessage[]; kind?: 'micro' }
  | { action: 'compact'; budget: number; history?: readonly ChatMessage[] }
  | { action: 'overflow'; error: { code: 'CONTEXT_OVERFLOW'; message: string } }

/** Foldable count for `decideContext`: everything older than the retained window. */
export function foldableCount(history: readonly ChatMessage[], retained = RETAINED_MESSAGE_COUNT): number {
  return Math.max(0, history.length - retained)
}

/**
 * R5/R15/R16 + R5b/R6b〔2026-12-13 修订〕: the synchronous half of the
 * checkpoint — gate, estimate, decide. `enabled:false` short-circuits to
 * `ok` (nothing is managed); `compressEnabled:false` runs the microcompact
 * projection when over the trigger but never compacts or fails; the R6b
 * message window forces a `compact` even below the token threshold (R24's
 * micro-first is skipped there — clearing tool results cannot shrink the
 * message count).
 */
export function planContextCheckpoint(input: CheckpointScanInput): CheckpointPlan {
  const policy = input.policy ?? DEFAULT_CONTEXT_POLICY
  if (!policy.enabled) return { action: 'ok' }
  const budget = budgetOf({ contextWindow: input.contextWindow, maxOutput: input.maxOutput })
  const estimate = estimateContext({ tools: input.tools, messages: input.history })
  const threshold = compactionThreshold(budget, policy.compressThresholdPercent)
  const retained = retainedCountOf(policy)
  const overWindow = policy.maxMessages !== null && input.history.length > policy.maxMessages
  if (estimate < threshold && !overWindow) return { action: 'ok' }
  if (!autoCompactionOn(policy)) {
    // R5b: summaries are off — clear oversized tool results when over the
    // trigger, adopt the projection, and never fail the turn from here.
    const micro = microcompactToolResults(input.history, { tools: input.tools })
    if (micro.cleared > 0) return { action: 'ok', history: micro.messages, kind: 'micro' }
    return { action: 'ok' }
  }
  if (foldableCount(input.history, retained) === 0) {
    return {
      action: 'overflow',
      error: {
        code: 'CONTEXT_OVERFLOW',
        message: 'context estimate exceeds the model budget with nothing to fold',
      },
    }
  }
  // R24: token-pressure compaction clears old oversized tool results first
  // (below the threshold again → adopt the projection and stop); the R6b
  // window compacts directly — clearing results cannot reduce the count.
  if (!overWindow) {
    const micro = microcompactToolResults(input.history, { tools: input.tools })
    if (micro.cleared > 0) {
      const microEstimate = estimateContext({ tools: input.tools, messages: micro.messages })
      if (microEstimate < threshold) {
        return { action: 'ok', history: micro.messages, kind: 'micro' }
      }
      return { action: 'compact', budget, history: micro.messages }
    }
  }
  return { action: 'compact', budget }
}

/** Inputs of the asynchronous half: run the compaction the plan asked for. */
export interface CompactionApplyInput {
  history: readonly ChatMessage[]
  /** Re-estimation inputs for the post-compaction overflow check (R11). */
  tools: readonly ChatTool[]
  contextWindow: number
  maxOutput: number
  /** The budget the plan computed (R4). */
  budget: number
  /** Model port the summary request streams against (R6). */
  chat: ChatPort
  /** The active turn's abort signal; aborting cancels the compaction (R18). */
  signal: AbortSignal
  /**
   * R21〔2026-12-04 补〕: the recovery-context block derived by the caller's
   * optional `recoveryContext` dep (S-01 R34); non-empty text is appended to
   * the summary message, absent/null/'' leaves it byte-identical to R8.
   */
  recoveryBlock?: string | undefined
  /** R25〔2026-12-13 补〕: the policy in force — its retained count (R6) applies. */
  policy?: ContextPolicy | undefined
}

/** What one applied compaction tells the machine to do next. */
export type CompactionApplyResult =
  | { kind: 'compacted'; history: ChatMessage[]; summary: string; droppedMessages: number }
  | { kind: 'failed'; error: { code: string; message: string } }
  | { kind: 'cancelled' }

/**
 * R6/R8/R10/R11/R17: fold the working set, replace it with the R8
 * summary-first working set, and fail on overflow-after-compaction. The
 * input working set is never mutated; the caller adopts the returned
 * history and publishes `context.compacted`.
 */
export async function applyContextCompaction(input: CompactionApplyInput): Promise<CompactionApplyResult> {
  const policy = input.policy ?? DEFAULT_CONTEXT_POLICY
  const retained = retainedCountOf(policy)
  let summary: string
  let droppedMessages: number
  try {
    const result = await compact(input.history, input.chat, { signal: input.signal, retainedMessages: retained })
    summary = result.summary
    droppedMessages = result.droppedMessages
  } catch (error) {
    if (input.signal.aborted) return { kind: 'cancelled' }
    const code = error instanceof ContextError ? error.code : 'COMPACTION_FAILED'
    return { kind: 'failed', error: { code, message: reasonOf(error) } }
  }
  const history = withSummaryMessage(input.history, summary, input.recoveryBlock, retained)
  const estimate = estimateContext({ tools: input.tools, messages: history })
  if (exceedsBudget(estimate, input.budget)) {
    return {
      kind: 'failed',
      error: { code: 'CONTEXT_OVERFLOW', message: 'context still exceeds the budget after compaction' },
    }
  }
  return { kind: 'compacted', history, summary, droppedMessages }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
