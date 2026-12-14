import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { ApprovalNotificationBridge, DEFAULT_APPROVAL_NOTIFY_MS } from './approval-bridge.js'
import { NotificationService } from './service.js'

/** S-14 examples E16/E17: the approval-wait threshold bridge (R14). */

/** Lets the async `create()` started by a fired timer settle before listing. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

function world(thresholdMs?: number): {
  bridge: ApprovalNotificationBridge
  notifications: NotificationService
  clock: FakeClock
} {
  const clock = new FakeClock(1000)
  const notifications = new NotificationService({ store: new FakeStorePort(), clock })
  const bridge = new ApprovalNotificationBridge(
    thresholdMs === undefined ? { notifications, clock } : { notifications, clock, thresholdMs },
  )
  return { bridge, notifications, clock }
}

describe('ApprovalNotificationBridge', () => {
  it('defaults the threshold to 0 (notify immediately)', () => {
    expect(DEFAULT_APPROVAL_NOTIFY_MS).toBe(0)
    const { bridge } = world()
    bridge.open({ approvalId: 'a_1', title: 'Run rm -rf /tmp/x' })
    expect(bridge.pendingCount()).toBe(1)
  })

  it('E16: with the default threshold, one clock tick produces the warning notification', async () => {
    const { bridge, notifications, clock } = world()
    bridge.open({ approvalId: 'a_1', title: 'Run rm -rf /tmp/x', command: 'rm -rf /tmp/x' })
    clock.advance(0)
    await flush()
    const { items } = await notifications.list()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      level: 'warning',
      title: 'Approval required',
      body: 'Run rm -rf /tmp/x · rm -rf /tmp/x',
    })
    // The frame rides along for the caller to publish (R12).
    expect(items[0]?.id).toBe('n_1')
    expect(bridge.pendingCount()).toBe(0)
    // Closing after the fact is a no-op.
    bridge.close('a_1')
    expect((await notifications.list()).items).toHaveLength(1)
  })

  it('E17: settling within the threshold cancels the timer and produces nothing', async () => {
    const { bridge, notifications, clock } = world(5000)
    bridge.open({ approvalId: 'a_2', title: 'Run command' })
    bridge.close('a_2')
    clock.advance(60000)
    expect((await notifications.list()).items).toHaveLength(0)
    expect(bridge.pendingCount()).toBe(0)
  })

  it('notifies only when the wait exceeds the configured threshold', async () => {
    const { bridge, notifications, clock } = world(5000)
    bridge.open({ approvalId: 'a_3', title: 'Run command' })
    clock.advance(4999)
    await flush()
    expect((await notifications.list()).items).toHaveLength(0)
    clock.advance(1)
    await flush()
    const { items } = await notifications.list()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ level: 'warning', title: 'Approval required', body: 'Run command' })
  })

  it('re-opening an open approval is a no-op and each approval notifies once', async () => {
    const { bridge, notifications, clock } = world()
    bridge.open({ approvalId: 'a_4', title: 'Run command' })
    bridge.open({ approvalId: 'a_4', title: 'Run command' })
    expect(bridge.pendingCount()).toBe(1)
    clock.advance(0)
    await flush()
    bridge.open({ approvalId: 'a_5', title: 'Run command' })
    clock.advance(0)
    await flush()
    const { items } = await notifications.list()
    expect(items.map((item) => item.id)).toEqual(['n_2', 'n_1'])
  })
})
