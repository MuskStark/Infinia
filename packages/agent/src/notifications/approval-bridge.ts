import type { Clock, ClockTimer } from '@infinia/v2-protocol'

import type { NotificationCreateInput, NotificationCreateResult } from './service.js'

/**
 * Approval-wait bridge (spec S-14 R14, example E16/E17): the seam a session
 * orchestrator attaches to `PermissionBrokerService`. Every approval that
 * starts waiting opens a timer; if it is still unresolved after the threshold,
 * a `warning` notification is created through `NotificationService.create()`
 * (which also yields the `notification.created` frame). Settling within the
 * threshold — allow, deny, timeout or cancel — cancels the timer and produces
 * nothing. The bridge never touches approval semantics (S-03 fail-closed).
 */

/** Default wait before notifying; `0` = immediately (S-14 R14). */
export const DEFAULT_APPROVAL_NOTIFY_MS = 0

/** The only service surface the bridge uses (S-14 R13 producer interface). */
export interface ApprovalNotificationProducer {
  create(input: NotificationCreateInput): Promise<NotificationCreateResult>
}

export interface ApprovalNotificationBridgeOptions {
  /** The notification store; structural so the composition root can wrap `create`. */
  notifications: ApprovalNotificationProducer
  clock: Clock
  /** Waiting time before notifying; defaults to {@link DEFAULT_APPROVAL_NOTIFY_MS}. */
  thresholdMs?: number
}

/** What the orchestrator reports when an approval starts waiting. */
export interface ApprovalOpenInfo {
  approvalId: string
  /** The approval request title; becomes the notification body. */
  title: string
  /** Full command line; appended to the body when present. */
  command?: string
}

function bodyOf(info: ApprovalOpenInfo): string {
  return info.command === undefined ? info.title : `${info.title} · ${info.command}`
}

export class ApprovalNotificationBridge {
  private readonly notifications: ApprovalNotificationProducer
  private readonly clock: Clock
  private readonly thresholdMs: number
  private readonly pending = new Map<string, ClockTimer>()

  constructor(options: ApprovalNotificationBridgeOptions) {
    this.notifications = options.notifications
    this.clock = options.clock
    this.thresholdMs = options.thresholdMs ?? DEFAULT_APPROVAL_NOTIFY_MS
  }

  /** Approvals waiting and not yet notified (test introspection). */
  pendingCount(): number {
    return this.pending.size
  }

  /**
   * The approval started waiting; a notification is created once the wait
   * exceeds `thresholdMs`. Re-opening an open approval is a no-op.
   */
  open(info: ApprovalOpenInfo): void {
    if (this.pending.has(info.approvalId)) return
    const timer = this.clock.setTimeout(() => {
      this.pending.delete(info.approvalId)
      // The store port is the only failure source; producers must not turn a
      // missed notification into an approval failure, so swallow store errors.
      void this.notifications
        .create({ level: 'warning', kind: 'approval', title: 'Approval required', body: bodyOf(info) })
        .catch(() => undefined)
    }, this.thresholdMs)
    this.pending.set(info.approvalId, timer)
  }

  /** The approval settled (user, timeout or cancel); cancels a pending timer (R14). */
  close(approvalId: string): void {
    const timer = this.pending.get(approvalId)
    if (timer === undefined) return
    this.pending.delete(approvalId)
    timer.cancel()
  }
}
