import { DEFAULT_NOTIFICATION_POLICY, type NotificationPolicy } from '@infinia/v2-protocol'
import { type Event, type Run } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { UnattendedRunMonitor, type NotificationProducer } from './run-monitor.js'

// S-11 无人值守的通知 (card R2.9): schedule-triggered runs only — an approval
// pause immediately produces one `warning` notification (E7) and a failed run
// produces exactly one `error` notification (E8/R12). Every notification is
// also handed to the host as a `notification.created` frame via `onFrame`.

function frame(seq: number, type: 'approval.requested' | 'run.updated', payload: Record<string, unknown>): Event {
  return {
    seq,
    ts: '2026-12-03T08:00:00.000Z',
    sessionId: 'r_1',
    turnId: null,
    type,
    payload,
  } as Event
}

class RecordingProducer implements NotificationProducer {
  readonly created: Array<{ level: string; title: string; body?: string }> = []
  private counter = 0
  create = async (input: { level: 'info' | 'success' | 'warning' | 'error'; title: string; body?: string }) => {
    this.created.push({ ...input })
    this.counter += 1
    const event: Event = {
      seq: this.counter,
      ts: '2026-12-03T08:00:00.000Z',
      sessionId: '',
      turnId: null,
      type: 'notification.created',
      payload: {
        notificationId: `n_${this.counter}`,
        level: input.level,
        title: input.title,
        ...(input.body !== undefined ? { body: input.body } : {}),
      },
    }
    return { notification: { id: `n_${this.counter}`, level: input.level, title: input.title, createdAt: event.ts }, event }
  }
}

interface Rig {
  producer: RecordingProducer
  frames: Event[]
  runs: Map<string, Run>
  monitor: UnattendedRunMonitor
}

function rig(): Rig {
  const producer = new RecordingProducer()
  const frames: Event[] = []
  const runs = new Map<string, Run>()
  const monitor = new UnattendedRunMonitor({
    notifications: producer,
    getRun: async (runId) => runs.get(runId) ?? null,
    onFrame: (event) => frames.push(event),
  })
  return { producer, frames, runs, monitor }
}

describe('UnattendedRunMonitor.onRunEvent', () => {
  it('E7: an approval pause immediately creates one warning notification', async () => {
    const { monitor, producer, frames } = rig()
    await monitor.onRunEvent(
      frame(1, 'approval.requested', {
        approvalId: 'a_1',
        callId: 'c_1',
        title: 'Run command',
        command: 'rm -rf /tmp/x',
        reason: 'execute',
        options: [],
      }),
      'schedule',
    )
    expect(producer.created).toHaveLength(1)
    expect(producer.created[0]?.level).toBe('warning')
    expect(producer.created[0]?.title).toBe('Approval required')
    expect(producer.created[0]?.body).toBe('Run command')
    expect(frames).toHaveLength(1)
    expect(frames[0]?.type).toBe('notification.created')
  })

  it('notifies once per approval id, even if the frame repeats', async () => {
    const { monitor, producer } = rig()
    const request = frame(1, 'approval.requested', { approvalId: 'a_1', callId: 'c_1', title: 't', reason: 'r', options: [] })
    await monitor.onRunEvent(request, 'schedule')
    await monitor.onRunEvent(request, 'schedule')
    expect(producer.created).toHaveLength(1)
  })

  it('E8: a failed schedule run creates one error notification carrying the run id and message', async () => {
    const { monitor, producer, runs } = rig()
    runs.set('r_1', {
      id: 'r_1',
      workflowId: 'w_1',
      status: 'failed',
      steps: [],
      startedAt: '2026-12-03T08:00:00.000Z',
      error: { code: 'STEP_FAILED', message: 'exit code 3' },
    })
    await monitor.onRunEvent(frame(1, 'run.updated', { runId: 'r_1', status: 'failed' }), 'schedule')
    expect(producer.created).toHaveLength(1)
    expect(producer.created[0]?.level).toBe('error')
    expect(producer.created[0]?.title).toBe('Run failed')
    expect(producer.created[0]?.body).toBe('Run r_1 failed: exit code 3')
  })

  it('R12: one failure notification per run even when several frames land', async () => {
    const { monitor, producer, runs } = rig()
    runs.set('r_1', {
      id: 'r_1',
      workflowId: 'w_1',
      status: 'failed',
      steps: [],
      startedAt: '2026-12-03T08:00:00.000Z',
    })
    await monitor.onRunEvent(frame(1, 'run.updated', { runId: 'r_1', status: 'failed' }), 'schedule')
    await monitor.onRunEvent(frame(2, 'run.updated', { runId: 'r_1', status: 'failed' }), 'schedule')
    expect(producer.created).toHaveLength(1)
  })

  it('falls back to a plain body when the run record carries no error message', async () => {
    const { monitor, producer } = rig()
    await monitor.onRunEvent(frame(1, 'run.updated', { runId: 'r_missing', status: 'failed' }), 'schedule')
    expect(producer.created).toHaveLength(1)
    expect(producer.created[0]?.body).toBe('Run r_missing failed')
  })

  it('manual and tool triggers never notify, and other frame types are ignored', async () => {
    const { monitor, producer } = rig()
    await monitor.onRunEvent(frame(1, 'approval.requested', { approvalId: 'a_1', title: 't', reason: 'r', options: [] }), 'manual')
    await monitor.onRunEvent(frame(2, 'approval.requested', { approvalId: 'a_2', title: 't', reason: 'r', options: [] }), 'tool')
    await monitor.onRunEvent(frame(3, 'run.updated', { runId: 'r_1', status: 'completed' }), 'schedule')
    await monitor.onRunEvent(frame(4, 'run.updated', { runId: 'r_2', status: 'cancelled' }), 'schedule')
    expect(producer.created).toHaveLength(0)
  })

  it('R7/E15: a budget-exhausted delivery failure produces one error notification', async () => {
    const { monitor, producer, frames } = rig()
    await monitor.notifyDeliveryFailure('sc_001', 'the session budget is exhausted')
    expect(producer.created).toHaveLength(1)
    expect(producer.created[0]?.level).toBe('error')
    expect(producer.created[0]?.title).toBe('Run failed')
    expect(producer.created[0]?.body).toBe('Run sc_001 delivery failed: the session budget is exhausted')
    expect(frames[0]?.type).toBe('notification.created')
  })
})

// specs/settings R40 (card 灰色设置〔2026-12-13 补〕): the notifications page's
// centre gate — `centerSystem:false` drops the automatic reminders before
// anything is created or published.
describe('UnattendedRunMonitor centre gate (specs/settings R40)', () => {
  it('drops approval and run-failure reminders while centerSystem is off', async () => {
    const producer = new RecordingProducer()
    const frames: Event[] = []
    const runs = new Map<string, Run>()
    const policyRef: { current: NotificationPolicy } = { current: { ...DEFAULT_NOTIFICATION_POLICY, centerSystem: false } }
    const monitor = new UnattendedRunMonitor({
      notifications: producer,
      getRun: async (runId) => runs.get(runId) ?? null,
      onFrame: (event) => frames.push(event),
      notificationsRef: policyRef,
    })
    await monitor.onRunEvent(
      frame(1, 'approval.requested', { approvalId: 'a_1', callId: 'c_1', title: 'Run command', reason: 'execute', options: [] }),
      'schedule',
    )
    await monitor.onRunEvent(frame(2, 'run.updated', { runId: 'r_9', status: 'failed' }), 'schedule')
    expect(producer.created).toEqual([])
    expect(frames).toEqual([])
    // Re-enabling records again.
    policyRef.current = { ...policyRef.current, centerSystem: true }
    await monitor.onRunEvent(
      frame(3, 'approval.requested', { approvalId: 'a_2', callId: 'c_2', title: 'Run command', reason: 'execute', options: [] }),
      'schedule',
    )
    expect(producer.created).toHaveLength(1)
    expect(frames).toHaveLength(1)
  })

  it('without a wired policy everything records (the pre-R40 behaviour)', async () => {
    const { monitor, producer } = rig()
    await monitor.onRunEvent(
      frame(1, 'approval.requested', { approvalId: 'a_1', callId: 'c_1', title: 'Run command', reason: 'execute', options: [] }),
      'schedule',
    )
    expect(producer.created).toHaveLength(1)
  })
})
