import type { Event, Logger, NotificationPolicy, Run, RunTrigger } from '@infinia/v2-protocol'

import { isCenterGated } from '../notifications/service.js'
import type { NotificationCreateInput, NotificationCreateResult } from '../notifications/service.js'

/**
 * Unattended notification producer (S-11 无人值守的通知, card R2.9): runs
 * started by the scheduler have no interactive turn, so an approval pause and
 * a failure each surface as a notification. The composition root forwards
 * every run frame together with the run's trigger to
 * {@link UnattendedRunMonitor.onRunEvent} — only `trigger:"schedule"` frames
 * produce anything (E7/E8/R12). The monitor never touches approval or run
 * semantics; it also exposes the R7 delivery-failure notification used by the
 * scheduler's budget gate.
 */

/** The only notification surface the monitor uses (S-14 R13 producer interface). */
export interface NotificationProducer {
  create(input: NotificationCreateInput): Promise<NotificationCreateResult>
}

/** Run lookup for the failure body; resolves null when the run is unknown. */
export type RunLookup = (runId: string) => Promise<Run | null>

export interface UnattendedRunMonitorDeps {
  notifications: NotificationProducer
  getRun: RunLookup
  logger?: Logger
  /** The host's frame publisher; receives every `notification.created` frame. */
  onFrame?: (event: Event) => void
  /**
   * specs/settings R40 (card 灰色设置): the notifications page's centre gate —
   * `centerSystem:false` drops the approval and run-failure reminders before
   * anything is created or published. Absent = the policy is not wired
   * (everything records, the pre-R40 behaviour).
   */
  notificationsRef?: { current: NotificationPolicy }
}

export class UnattendedRunMonitor {
  private readonly deps: UnattendedRunMonitorDeps
  /** Approval ids already notified (one notification per request). */
  private readonly notifiedApprovals = new Set<string>()
  /** Run ids already notified (R12: one closing notification per run). */
  private readonly notifiedFailures = new Set<string>()

  constructor(deps: UnattendedRunMonitorDeps) {
    this.deps = deps
  }

  /**
   * The frame seam the composition root wires from the workflow engine's
   * `onFrame`/`onApprovalRequired`. Non-schedule triggers are ignored (manual
   * runs report in the calling turn; `tool` runs in the caller's result).
   */
  async onRunEvent(frame: Event, trigger: RunTrigger): Promise<void> {
    if (trigger !== 'schedule') return
    if (frame.type === 'approval.requested') {
      const approvalId = frame.payload.approvalId
      if (this.notifiedApprovals.has(approvalId)) return
      this.notifiedApprovals.add(approvalId)
      await this.publish({
        level: 'warning',
        kind: 'approval',
        title: 'Approval required',
        body: frame.payload.title,
      })
      return
    }
    if (frame.type === 'run.updated' && frame.payload.status === 'failed') {
      const runId = frame.payload.runId
      if (this.notifiedFailures.has(runId)) return
      this.notifiedFailures.add(runId)
      const run = await this.deps.getRun(runId).catch(() => null)
      const message = run?.error?.message
      await this.publish({
        level: 'error',
        kind: 'runFailed',
        title: 'Run failed',
        body: message === undefined ? `Run ${runId} failed` : `Run ${runId} failed: ${message}`,
      })
    }
  }

  /**
   * R7/E15: a delivery that never became a run (budget exhausted) still
   * produces one failure notification; the schedule id names the source.
   */
  async notifyDeliveryFailure(scheduleId: string, message: string): Promise<void> {
    await this.publish({
      level: 'error',
      kind: 'runFailed',
      title: 'Run failed',
      body: `Run ${scheduleId} delivery failed: ${message}`,
    })
  }

  /** Creates the notification and hands the global frame to the host. */
  private async publish(input: NotificationCreateInput): Promise<void> {
    const policy = this.deps.notificationsRef?.current
    if (policy !== undefined && input.kind !== undefined && isCenterGated(input.kind, policy)) return
    try {
      const result = await this.deps.notifications.create(input)
      this.deps.onFrame?.(result.event)
    } catch (error) {
      // A missed notification must never break the run pipeline.
      this.deps.logger?.warn('notification production failed', {
        title: input.title,
        reason: error instanceof Error ? error.message : 'unknown',
      })
    }
  }
}
