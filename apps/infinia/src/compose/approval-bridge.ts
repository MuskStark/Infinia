import { ApprovalNotificationBridge, isCenterGated } from '@infinia/v2-agent'
import type { NotificationCreateInput, NotificationCreateResult, NotificationService } from '@infinia/v2-agent'
import type { Clock, Event, NotificationPolicy } from '@infinia/v2-protocol'
import type { InMemoryEventBus } from '@infinia/v2-server'

/**
 * Approval-wait bridge (S-14 R14, card 快照接线): approvals waiting longer
 * than the threshold produce a warning notification whose
 * `notification.created` frame is republished onto the bus for the SSE
 * channel. Both session approvals and workflow-run approvals pass through
 * here — the bus carries both, keyed by their own sessionId.
 */
export function wireApprovalBridge(deps: {
  bus: InMemoryEventBus
  clock: Clock
  /** The notification service every automatic producer funnels through. */
  notifications: NotificationService
  /** specs/settings R40: the centre gate holder (absent = everything records). */
  notificationsRef?: { current: NotificationPolicy }
}): void {
  const bridge = new ApprovalNotificationBridge({
    notifications: {
      create: async (input: NotificationCreateInput): Promise<NotificationCreateResult> => {
        // R40: a gated approval reminder leaves NO store row and NO frame —
        // the stub result below is never published, and the bridge ignores it.
        const policy = deps.notificationsRef?.current
        if (policy !== undefined && isCenterGated(input.kind ?? 'approval', policy)) {
          return droppedResult(input)
        }
        const created = await deps.notifications.create(input)
        deps.bus.publish(created.event)
        return created
      },
    },
    clock: deps.clock,
  })
  deps.bus.subscribe((event: Event) => {
    if (event.type === 'approval.requested') {
      bridge.open({
        approvalId: event.payload.approvalId,
        title: event.payload.title,
        ...(event.payload.command === undefined ? {} : { command: event.payload.command }),
      })
    } else if (event.type === 'approval.resolved') {
      bridge.close(event.payload.approvalId)
    }
  })
}

/** The never-published answer for a gated create (R40): no store row was
 * written and no frame went out — the bridge only fire-and-forgets this. */
function droppedResult(input: NotificationCreateInput): NotificationCreateResult {
  return {
    notification: {
      id: `dropped-${Date.now()}`,
      level: 'warning',
      title: input.title,
      createdAt: new Date().toISOString(),
    },
    event: { type: 'notification.created', payload: {} } as unknown as Event,
  }
}
