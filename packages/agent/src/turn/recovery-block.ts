import type { ChatMessage, Logger } from '@infinia/v2-protocol'

import { deriveRecentFilePaths } from '../context/recovery.js'
import type { RecoveryContextState } from '../context/recovery.js'

import { errorMessage } from './frames.js'

/**
 * R34 (S-01 / S-05 R21/R22): the recovery-context block for one compaction.
 * Extracted verbatim from a `TurnMachine` private method (card 工具调度) so
 * `machine.ts` keeps headroom under the 500-line gate — a pure move: same
 * consult-once-per-compaction contract, same failure degradation (warn and
 * proceed without the block; no retry, no turn failure).
 */
export interface RecoveryBlockInput {
  /** The machine's optional `recoveryContext` dep; absent → no block. */
  provider: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  sessionId: string
  turnId: string
  /** The live working set, for the recent-files derivation (S-05 R22). */
  history: readonly ChatMessage[]
  /** Turns started by this runtime, handed to the provider. */
  turnCount: number
  logger: Logger | undefined
}

/**
 * The recovery block for one compaction, or undefined when the dep is
 * absent, returned nothing usable, or failed.
 */
export async function recoveryBlockOf(input: RecoveryBlockInput): Promise<string | undefined> {
  const provider = input.provider
  if (provider === undefined) return undefined
  try {
    const text = await provider({
      sessionId: input.sessionId,
      recentFilePaths: deriveRecentFilePaths(input.history),
      turnCount: input.turnCount,
    })
    return text === null || text === '' ? undefined : text
  } catch (error) {
    input.logger?.warn('recovery context provider failed; compacting without the block', {
      sessionId: input.sessionId,
      turnId: input.turnId,
      message: errorMessage(error),
    })
    return undefined
  }
}
