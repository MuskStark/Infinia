/// <reference types="node" />

import type { ChatMessage, ChatPort } from '@infinia/v2-protocol'

import { RETAINED_MESSAGE_COUNT } from './budget.js'
import { ContextError } from './context-error.js'
import { buildSummaryRequest, isWellFormedSummary, retainedStart } from './summary.js'

/**
 * R6/R9/R10 compaction (S-05): fold the working set's older messages into a
 * summary via the injected ChatPort, keeping the newest messages out of it.
 * Pure with respect to the working set — the caller derives the new set with
 * `withSummaryMessage` and appends the `context.compacted` record; this
 * module never touches the session log.
 */

const MAX_SUMMARY_ATTEMPTS = 2

export interface CompactionResult {
  /** The R7-format summary text (payload of the `context.compacted` record). */
  summary: string
  /** Number of folded messages (payload of the `context.compacted` record). */
  droppedMessages: number
}

export interface CompactionOptions {
  /** Propagated to the summary request; an aborted signal fails the attempt. */
  signal?: AbortSignal
  /**
   * R6〔2026-12-13 修订〕: how many of the newest messages stay out of the
   * summary (the policy's `maxMessages`, else the default 4).
   */
  retainedMessages?: number | undefined
}

/**
 * Compact the working set: keep the last `retainedMessages` messages
 * (default {@link RETAINED_MESSAGE_COUNT}), summarize everything older.
 * Fails with `CONTEXT_OVERFLOW` when there is nothing foldable (R11) and
 * with `COMPACTION_FAILED` when both summary attempts fail or come back
 * off-format (R10). On failure the working set is untouched and no
 * `context.compacted` record is produced.
 */
export async function compact(
  workingSet: readonly ChatMessage[],
  chat: ChatPort,
  options?: CompactionOptions,
): Promise<CompactionResult> {
  const retained = options?.retainedMessages ?? RETAINED_MESSAGE_COUNT
  const foldedCount = retainedStart(workingSet, retained)
  if (foldedCount <= 0) {
    throw new ContextError(
      'CONTEXT_OVERFLOW',
      'nothing to fold: the working set is within the retained message window',
    )
  }
  const folded = workingSet.slice(0, foldedCount)
  const request = buildSummaryRequest(folded)
  const signal = options?.signal ?? new AbortController().signal

  let lastFailure = 'summary request failed'
  for (let attempt = 0; attempt < MAX_SUMMARY_ATTEMPTS; attempt += 1) {
    let text = ''
    try {
      for await (const event of chat.stream(request, signal)) {
        if (event.type === 'text.delta') text += event.delta
      }
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error)
      continue
    }
    if (isWellFormedSummary(text)) {
      return { summary: text, droppedMessages: foldedCount }
    }
    lastFailure = 'summary did not match the required four-section format'
  }
  throw new ContextError(
    'COMPACTION_FAILED',
    `compaction failed after ${MAX_SUMMARY_ATTEMPTS} attempts: ${lastFailure}`,
  )
}
