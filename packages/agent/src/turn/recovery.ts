import type { RoundResult, Termination } from './types.js'

/**
 * Core stream recovery (S-01 R35〔2026-12-04 补〕, card 流中断恢复): after the
 * R28 retention, a retryable mid-stream failure re-requests the model from
 * the retained anchor with the machine's own per-turn budget instead of
 * failing the turn outright (R11). Design reference: ZCode
 * `model/stream-error-retry.md`「已收到 SSE Event 后的恢复语义」 and
 * `model/streaming-tool-execution-and-recovery.md`「Recovery Anchors」/
 * 「Failure Policy」— retry from committed agent state, not from partial text.
 * The classification is structural (R30's `isContextOverflowError` reads the
 * same shape): the agent core never imports adapter types.
 */

/** R35: recovery attempts per TURN (not per step); overridable per machine. */
export const DEFAULT_STREAM_RECOVERY_ATTEMPTS = 2

const TIME_LIMIT_ERROR = { code: 'TURN_TIME_LIMIT_EXCEEDED', message: 'turn wall-clock limit exceeded' }
const ROUND_LIMIT_ERROR = { code: 'TURN_ROUND_LIMIT_EXCEEDED', message: 'tool round limit exceeded' }

/**
 * R35: true when the thrown value carries the adapters' retryable marker
 * (`retryable === true` on the error record). Context overflow is never
 * retryable here — it owns the R30 reactive-compaction path; every failure
 * without the flag (auth, business/quota codes, other 4xx) fails the turn
 * immediately as R11, without consuming budget.
 */
export function isRetryableStreamError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const record = error as Error & { retryable?: unknown; code?: unknown }
  if (record.code === 'UPSTREAM_CONTEXT_OVERFLOW') return false
  return record.retryable === true
}

/** The machine's state the step-round loop needs, re-read on every use. */
export interface StepRoundDeps {
  /** One model-request round (`runRound` with the machine's fresh deps). */
  runRound(): Promise<RoundResult>
  /** The R30 reactive compaction; consulted at most once per model step. */
  compactReactive(): Promise<Termination | null>
  isCancelled(): boolean
  isWallClockTripped(): boolean
  /** Remaining per-turn recovery budget (R35). */
  recoveryBudget(): number
  consumeRecovery(): void
}

/**
 * The rounds of ONE model step (R30 + R35): reactive overflow compaction at
 * most once per step (R30 守卫), then a retryable stream failure consumes one
 * unit of the per-turn budget and re-requests — the retained anchor is
 * already in history (`round.ts` appended it), and the failed step's partial
 * text stays out of it. User cancel and the wall clock settle the turn
 * before any retry (R17/R10; R35 永不重试). Returns the step's termination,
 * or null when the step backfilled tool results and the loop continues at
 * the next boundary.
 */
export async function runStepRounds(deps: StepRoundDeps): Promise<Termination | null> {
  let compacted = false
  for (;;) {
    if (deps.isCancelled()) return { kind: 'cancelled' }
    if (deps.isWallClockTripped()) return { kind: 'failed', error: TIME_LIMIT_ERROR }
    const round = await deps.runRound()
    if (deps.isCancelled()) return { kind: 'cancelled' }
    if (deps.isWallClockTripped()) return { kind: 'failed', error: TIME_LIMIT_ERROR }
    if (round.upstreamFailure === null) {
      if (round.limitTripped) return { kind: 'failed', error: ROUND_LIMIT_ERROR }
      if (!round.hasToolCalls) return { kind: 'completed' }
      return null
    }
    if (round.overflow && !compacted) {
      // R30: the SAME compaction closed loop, then the in-place retry.
      const stop = await deps.compactReactive()
      if (stop !== null) return stop
      compacted = true
      continue
    }
    if (round.retryable && deps.recoveryBudget() > 0) {
      deps.consumeRecovery()
      continue
    }
    return { kind: 'failed', error: round.upstreamFailure }
  }
}
