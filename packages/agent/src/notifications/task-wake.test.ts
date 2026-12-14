import { describe, expect, it } from 'vitest'

import { FakeLogger } from '@infinia/v2-protocol'
import type { BackgroundTask, SessionStatus, TurnInput } from '@infinia/v2-protocol'

import { createTaskCompletionWaker, taskNotificationText } from './task-wake.js'

const T0 = Date.parse('2026-12-02T08:00:00.000Z')

function record(startedAtMs: number, overrides: Partial<BackgroundTask> = {}): BackgroundTask {
  return {
    taskId: 'task_1',
    sessionId: 's_1',
    toolCallId: 'c_1',
    command: 'npm run build',
    status: 'completed',
    exitCode: 0,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(startedAtMs + 1000).toISOString(),
    outputPath: '/data/tasks/s_1/task_1.log',
    summary: 'ran npm run build (exit 0)',
    ...overrides,
  }
}

interface HostProbe {
  starts: TurnInput[]
  queues: TurnInput[]
  status: SessionStatus
  lastUserTurnAtMs: number | null
  failStartWith?: unknown
  failQueueWith?: unknown
}

function makeHost(probe: HostProbe) {
  return {
    status: (): SessionStatus => probe.status,
    queue: (input: TurnInput): void => {
      if (probe.failQueueWith !== undefined) throw probe.failQueueWith
      probe.queues.push(input)
    },
    startNotificationTurn: (input: TurnInput): void => {
      if (probe.failStartWith !== undefined) throw probe.failStartWith
      probe.starts.push(input)
    },
    lastUserTurnAtMs: (): number | null => probe.lastUserTurnAtMs,
    now: (): number => T0 + 60_000,
    log: new FakeLogger(),
  }
}

describe('task completion waker (turn/SPEC.md R42, card C33)', () => {
  it('idle + no later user turn starts exactly one notification turn with the fixed text', () => {
    const probe: HostProbe = { starts: [], queues: [], status: 'idle', lastUserTurnAtMs: null }
    const waker = createTaskCompletionWaker(makeHost(probe))
    waker(record(T0), 'done\n')
    expect(probe.starts).toHaveLength(1)
    expect(probe.queues).toHaveLength(0)
    expect(probe.starts[0]).toEqual({
      text: `<task-notification>Background command "npm run build" (task task_1) finished with exit code 0. Output tail: done\n.</task-notification>`,
    })
  })

  it('a busy session queues the notification (position last via the existing queue)', () => {
    const probe: HostProbe = { starts: [], queues: [], status: 'running', lastUserTurnAtMs: null }
    createTaskCompletionWaker(makeHost(probe))(record(T0), '')
    expect(probe.queues).toHaveLength(1)
    expect(probe.starts).toHaveLength(0)
    expect(probe.queues[0]?.text).toContain('<task-notification>')
  })

  it('no delivery when the user sent a later turn', () => {
    const probe: HostProbe = { starts: [], queues: [], status: 'idle', lastUserTurnAtMs: T0 + 5000 }
    createTaskCompletionWaker(makeHost(probe))(record(T0), 'done\n')
    expect(probe.starts).toHaveLength(0)
    expect(probe.queues).toHaveLength(0)
  })

  it('a user turn older than the task start still wakes', () => {
    const probe: HostProbe = { starts: [], queues: [], status: 'idle', lastUserTurnAtMs: T0 - 1000 }
    createTaskCompletionWaker(makeHost(probe))(record(T0), '')
    expect(probe.starts).toHaveLength(1)
  })

  it('an entry flip after the decision falls back to the other branch once', () => {
    // Decided idle → start, but the session turned busy: queue instead.
    const busyNow: HostProbe = {
      starts: [],
      queues: [],
      status: 'idle',
      lastUserTurnAtMs: null,
      failStartWith: Object.assign(new Error('session has an active turn'), { code: 'SESSION_BUSY' }),
    }
    createTaskCompletionWaker(makeHost(busyNow))(record(T0), '')
    expect(busyNow.starts).toHaveLength(0)
    expect(busyNow.queues).toHaveLength(1)
    // Decided busy → queue, but the turn just ended: start instead.
    const idleNow: HostProbe = {
      starts: [],
      queues: [],
      status: 'running',
      lastUserTurnAtMs: null,
      failQueueWith: Object.assign(new Error('session is idle'), { code: 'UNPROCESSABLE_SESSION_IDLE' }),
    }
    createTaskCompletionWaker(makeHost(idleNow))(record(T0), '')
    expect(idleNow.queues).toHaveLength(0)
    expect(idleNow.starts).toHaveLength(1)
  })

  it('a second failure after the fallback gives up without throwing', () => {
    const probe: HostProbe = {
      starts: [],
      queues: [],
      status: 'idle',
      lastUserTurnAtMs: null,
      failStartWith: Object.assign(new Error('no model'), { code: 'UNPROCESSABLE_NO_MODEL' }),
      failQueueWith: new Error('still busy'),
    }
    const host = makeHost(probe)
    expect(() => createTaskCompletionWaker(host)(record(T0), '')).not.toThrow()
    expect(probe.starts).toHaveLength(0)
    expect(probe.queues).toHaveLength(0)
  })

  it('taskNotificationText matches the spec template', () => {
    expect(taskNotificationText(record(T0, { exitCode: 3 }), 'tail text')).toBe(
      `<task-notification>Background command "npm run build" (task task_1) finished with exit code 3. Output tail: tail text.</task-notification>`,
    )
  })
})
