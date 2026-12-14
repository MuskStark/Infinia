/// <reference types="node" />

import type { ChatMessage, ChatPort, ChatTool, Logger } from '@infinia/v2-protocol'

import { DEFAULT_MAX_OUTPUT, applyContextCompaction, budgetOf } from '../context/index.js'
import type { RecoveryContextState } from '../context/recovery.js'
import type { TurnFrame } from './frames.js'
import { recoveryBlockOf } from './recovery-block.js'
import type { ActiveTurn, ResolvedModel, Termination } from './types.js'

/**
 * The apply+publish half of the S-05 compaction closed loop (R15/R16),
 * shared by the proactive checkpoint and the R30 reactive path: consult the
 * R34 recovery provider (its block rides the summary message), apply, hand
 * the returned history back, publish the same `context.compacted` frame.
 * The caller tombstones its R33 prompt snapshot so the next request
 * re-renders once. Extracted from `machine.ts` (500-line gate) — behaviour
 * unchanged. Returns the turn's termination when the compaction ends the
 * turn; null when the history was replaced and the request may proceed.
 */

/** What the loop needs from the owning machine. */
export interface CompactionDeps {
  history: ChatMessage[]
  tools: readonly ChatTool[]
  chat: ChatPort
  /** R34: the optional compaction recovery-context provider. */
  recoveryContext: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  logger: Logger | undefined
  publish(frame: TurnFrame): void
  envelope(turnId: string): { ts: string; sessionId: string; turnId: string }
  /** Adopts the compacted working set (the machine swaps its history here). */
  onApplied(history: ChatMessage[]): void
}

/** The machine's turn facts the loop reads. */
export interface CompactionTurn {
  sessionId: string
  turnsStarted: number
  turnId: string
  /** The turn's abort signal source (R10/R17).
   */
  controller: ActiveTurn['controller']
}

/** Applies one compaction; see the module doc for the return contract. */
export async function compactTurnHistory(
  deps: CompactionDeps,
  turn: CompactionTurn,
  model: ResolvedModel,
  budget?: number,
): Promise<Termination | null> {
  const maxOutput = model.maxOutput ?? DEFAULT_MAX_OUTPUT
  const applied = await applyContextCompaction({
    history: deps.history,
    tools: deps.tools,
    contextWindow: model.contextWindow,
    maxOutput,
    budget: budget ?? budgetOf({ contextWindow: model.contextWindow, maxOutput }),
    chat: deps.chat,
    // R25〔2026-12-13 补〕: the turn's policy — its retained count (R6) applies.
    policy: model.policy,
    signal: turn.controller.signal,
    recoveryBlock: await recoveryBlockOf({
      provider: deps.recoveryContext,
      sessionId: turn.sessionId,
      turnId: turn.turnId,
      history: deps.history,
      turnCount: turn.turnsStarted,
      logger: deps.logger,
    }),
  })
  if (applied.kind === 'failed') return { kind: 'failed', error: applied.error }
  if (applied.kind === 'cancelled') return { kind: 'cancelled' }
  deps.onApplied(applied.history)
  deps.publish({
    ...deps.envelope(turn.turnId),
    type: 'context.compacted',
    payload: { summary: applied.summary, droppedMessages: applied.droppedMessages },
  })
  return null
}
