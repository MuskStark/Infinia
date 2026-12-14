import { FakeClock, FakeStorePort, type Clock, type Run, type StorePort } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { ScheduleService, type ScheduleWorkflowPort } from './schedule-service.js'
import { DEFAULT_TICK_MS, Scheduler } from './scheduler.js'

// S-11 服务层 (card R2.9): the tick loop — every due enabled schedule delivers
// once per beat, catch-up is at most one delivery (E6), the next beat is
// computed from the actual fire moment, and start()/stop() ride the injectable
// Clock timers so fake clocks drive the tests.

/** Local 2026-12-03 08:00 (E6's kind of morning). */
const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

function countingPort(): ScheduleWorkflowPort {
  let counter = 0
  return {
    exists: async () => true,
    getRun: async () => null,
    startRunForTrigger: async (request) => {
      counter += 1
      return {
        id: `r_${counter}`,
        workflowId: request.workflowId,
        status: 'running',
        trigger: request.trigger,
        steps: [],
        startedAt: new Date().toISOString(),
      } as Run
    },
  }
}

function makeService(clock: Clock, store: StorePort): ScheduleService {
  let counter = 0
  return new ScheduleService({
    store,
    clock,
    workflows: countingPort(),
    generateScheduleId: () => `sc_${String(++counter).padStart(3, '0')}`,
  })
}

/** Deterministic drain for the async tick bodies that timers kick off. */
async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('Scheduler.tick', () => {
  it('delivers every due enabled schedule once and recomputes the next beat from the fire moment', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(T0)
    const service = makeService(clock, store)
    await service.createSchedule({ name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await service.createSchedule({ name: 'b', trigger: { kind: 'interval', intervalSeconds: 120 }, workflowId: 'w_1' })
    const fired: string[] = []
    const scheduler = new Scheduler({ clock, schedules: service, onFire: (schedule) => fired.push(schedule.id) })
    clock.advance(60_000) // 08:01 — only `a` is due
    expect(await scheduler.tick()).toBe(1)
    clock.advance(60_000) // 08:02 — `b` is due, and `a`'s next beat (08:01 + 60s) is due too
    expect(await scheduler.tick()).toBe(2)
    expect(fired).toEqual(['sc_001', 'sc_001', 'sc_002'])
    // R5: an immediate second tick delivers nothing (next beats are in the future).
    expect(await scheduler.tick()).toBe(0)
  })

  it('E6: downtime across several beats catches up exactly once', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(T0)
    const service = makeService(clock, store)
    const created = await service.createSchedule({
      name: 'x',
      trigger: { kind: 'interval', intervalSeconds: 600 },
      workflowId: 'w_1',
    })
    if (!created.ok) throw new Error('create failed')
    const fired: string[] = []
    const scheduler = new Scheduler({ clock, schedules: service, onFire: (schedule) => fired.push(schedule.id) })
    clock.advance(40 * 60 * 1000) // restart at 08:40, nextFireAt was 08:10
    expect(await scheduler.tick()).toBe(1)
    expect((await service.listSchedules({ limit: 10 })).items[0]?.nextFireAt).toBe(
      new Date(T0 + 40 * 60 * 1000 + 600_000).toISOString(), // 08:50 — from the actual fire moment
    )
    clock.advance(9 * 60 * 1000) // 08:49 — silent
    expect(await scheduler.tick()).toBe(0)
    clock.advance(60 * 1000) // 08:50 — the re-laid beat
    expect(await scheduler.tick()).toBe(1)
    expect(fired).toEqual(['sc_001', 'sc_001'])
  })

  it('ignores disabled and not-yet-due schedules', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(T0)
    const service = makeService(clock, store)
    await service.createSchedule({ name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await service.updateSchedule('sc_001', { enabled: false })
    const fired: string[] = []
    const scheduler = new Scheduler({ clock, schedules: service, onFire: (schedule) => fired.push(schedule.id) })
    clock.advance(10 * 60 * 1000)
    expect(await scheduler.tick()).toBe(0)
    expect(fired).toEqual([])
  })

  it('serializes concurrent ticks instead of overlapping them', async () => {
    const clock = new FakeClock(T0)
    const release: { current: (() => void) | null } = { current: null }
    const gate = new Promise<void>((resolve) => {
      release.current = resolve
    })
    const schedule = {
      id: 'sc_001',
      name: 'a',
      trigger: { kind: 'interval', intervalSeconds: 60 } as const,
      workflowId: 'w_1',
      enabled: true,
      createdAt: new Date(T0).toISOString(),
      nextFireAt: new Date(T0).toISOString(),
    }
    const scheduler = new Scheduler({
      clock,
      schedules: {
        dueSchedules: async () => [schedule],
        deliver: async (due) => {
          await gate
          return {
            audit: {
              id: 'd_1',
              ts: new Date(clock.now()).toISOString(),
              kind: 'schedule',
              scheduleId: due.id,
              workflowId: due.workflowId,
              runId: 'r_1',
              outcome: 'started',
            },
            run: null,
          }
        },
        advanceAfterFire: async () => null,
      },
    })
    const first = scheduler.tick()
    const second = scheduler.tick()
    release.current?.()
    expect(await first).toBe(1)
    expect(await second).toBe(1)
  })
})

describe('Scheduler.start/stop', () => {
  it('ticks every tickMs on the injectable clock until stopped', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(T0)
    const service = makeService(clock, store)
    await service.createSchedule({ name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    const fired: string[] = []
    const scheduler = new Scheduler({
      clock,
      schedules: service,
      tickMs: 15_000,
      onFire: (schedule) => fired.push(schedule.id),
    })
    scheduler.start()
    expect(scheduler.isRunning()).toBe(true)
    clock.advance(DEFAULT_TICK_MS) // 08:00:15 — no beat yet (next fire 08:01)
    await settled()
    expect(fired).toEqual([])
    clock.advance(45_000) // 08:01 — due
    await settled()
    expect(fired).toEqual(['sc_001'])
    scheduler.stop()
    expect(scheduler.isRunning()).toBe(false)
    expect(clock.pendingTimerCount()).toBe(0)
    clock.advance(10 * 60 * 1000)
    await settled()
    expect(fired).toEqual(['sc_001'])
  })

  it('start is idempotent and honors a custom tickMs', async () => {
    const clock = new FakeClock(T0)
    let ticks = 0
    const scheduler = new Scheduler({
      clock,
      tickMs: 5_000,
      schedules: {
        dueSchedules: async () => {
          ticks += 1
          return []
        },
        deliver: async () => {
          throw new Error('nothing is due in this test')
        },
        advanceAfterFire: async () => null,
      },
    })
    scheduler.start()
    scheduler.start()
    expect(clock.pendingTimerCount()).toBe(1)
    clock.advance(5_000)
    await settled()
    clock.advance(5_000)
    await settled()
    scheduler.stop()
    expect(ticks).toBe(2) // the first beat is one tickMs after start
    clock.advance(5_000)
    await settled()
    expect(ticks).toBe(2)
  })
})
