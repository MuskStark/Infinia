import type { Clock, SessionEventInput } from '@infinia/v2-protocol'

import { approvalResolvedFrame, runUpdatedFrame } from './engine-frames.js'
import type { FrameBase } from './engine-frames.js'
import type { ApprovalWait, Execution } from './engine-execution.js'
import type { CompiledStep } from './model.js'

/**
 * The approval timeout of a suspended run (S-10 R23〔2026-12-14 补〕, card W1).
 * A step paused for an ask verdict must not hold the run forever: after
 * `DEFAULT_APPROVAL_TIMEOUT_MS` (120 000, the S-03 broker default; injectable
 * for tests through the engine's Clock) the wait resolves as
 * `{decision:'deny', by:'timeout'}` — the same fail-closed shape the broker
 * uses — and the step fails `PERMISSION_DENIED` with its `onFailure` strategy
 * applied exactly as a user deny would. Allow/deny/cancel settle immediately
 * and cancel the timer; a run cancel clears every pending timer, so no frame
 * lands after the run is terminal.
 */

/** Default budget before an unanswered approval resolves as timeout (S-10 R23). */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 120_000

/** What the timeout needs from the engine to resolve a wait on its own. */
export interface ApprovalTimeoutHooks {
  emit: (exec: Execution, frame: SessionEventInput) => Promise<void>
  base: (exec: Execution) => FrameBase
  failStep: (exec: Execution, step: CompiledStep, error: { code: string; message: string }) => void
  ensureLoop: (exec: Execution) => Promise<void>
  wake: (exec: Execution) => void
}

export class ApprovalTimeouts {
  private readonly clock: Clock
  private readonly timeoutMs: number
  private readonly hooks: ApprovalTimeoutHooks

  constructor(clock: Clock, timeoutMs: number, hooks: ApprovalTimeoutHooks) {
    this.clock = clock
    this.timeoutMs = timeoutMs
    this.hooks = hooks
  }

  /**
   * Arms the timer of one freshly suspended approval. No-op when the wait was
   * already settled while the pause's emissions were in flight.
   */
  arm(exec: Execution, wait: ApprovalWait): void {
    const stepId = wait.step.stepId
    if (exec.approvals.get(stepId) !== wait) return
    const timer = this.clock.setTimeout(() => {
      exec.approvalTimers.delete(stepId)
      void this.resolve(exec, wait).catch(() => {})
    }, this.timeoutMs)
    exec.approvalTimers.set(stepId, timer)
  }

  /** Cancels the timer of one settling approval (allow/deny). */
  disarm(exec: Execution, stepId: string): void {
    const timer = exec.approvalTimers.get(stepId)
    if (timer === undefined) return
    exec.approvalTimers.delete(stepId)
    timer.cancel()
  }

  /** Cancels every timer of the run — the cancel path (no leak, no late frame). */
  disarmAll(exec: Execution): void {
    for (const timer of exec.approvalTimers.values()) timer.cancel()
    exec.approvalTimers.clear()
  }

  /**
   * The timeout resolution (S-10 R23): mirror the deny branch of
   * `resumeAfterApproval` — resolved frame (`by:'timeout'`), `run.updated`
   * back to `running` only when no other approval is pending, the step failed
   * `PERMISSION_DENIED` with its failure strategy, then the loop resumes.
   */
  private async resolve(exec: Execution, wait: ApprovalWait): Promise<void> {
    const stepId = wait.step.stepId
    if (exec.cancelled || exec.approvals.get(stepId) !== wait) return
    exec.approvals.delete(stepId)
    await this.hooks.emit(exec, approvalResolvedFrame(this.hooks.base(exec), wait.approvalId, 'deny', 'timeout'))
    if (exec.approvals.size === 0) {
      await this.hooks.emit(exec, runUpdatedFrame(this.hooks.base(exec), exec.record.id, 'running'))
    }
    this.hooks.failStep(exec, wait.step, {
      code: 'PERMISSION_DENIED',
      message: `PERMISSION_DENIED: step "${stepId}" timed out waiting for approval after ${this.timeoutMs}ms`,
    })
    const promise = this.hooks.ensureLoop(exec)
    this.hooks.wake(exec)
    await promise
  }
}
