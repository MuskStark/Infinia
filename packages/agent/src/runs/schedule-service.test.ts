import {
  FakeClock,
  FakeStorePort,
  type CreateScheduleBody,
  type Event,
  type JsonValue,
  type Run,
  type RunTrigger,
  type SandboxLevel,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { WorkflowError } from '../workflow/run-store.js'
import { RUNS_AUDIT_PREFIX, type DeliveryAudit } from './schedule-record.js'
import { ScheduleError, ScheduleService, type ScheduleWorkflowPort } from './schedule-service.js'

// S-11 定时任务 (card R2.9): ScheduleService behind ScheduleRoutesDeps —
// creation validation (校验表), derived nextFireAt (五种规则), enable/disable,
// immediate fire, delivery audit (审计记录), unattended notification hookup.
// The scheduler-facing trio (dueSchedules/deliver/advanceAfterFire) is
// exercised through the Scheduler in scheduler.test.ts; here it is driven
// directly for the spec examples.

/** Spec E1's create moment: local 2026-12-03 08:00. */
const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

function runShape(id: string, workflowId: string, trigger: RunTrigger = 'schedule'): Run {
  return {
    id,
    workflowId,
    status: 'running',
    trigger,
    input: {},
    steps: [],
    startedAt: new Date().toISOString(),
  }
}

class FakeWorkflows {
  readonly existsSet = new Set<string>(['w_1'])
  readonly started: Array<{ workflowId: string; input?: JsonValue; sandbox?: SandboxLevel; trigger: RunTrigger }> = []
  readonly runsById = new Map<string, Run>()
  private counter = 0
  failNext: { code: 'BUDGET_EXHAUSTED' | 'WORKFLOW_NOT_FOUND' | 'UNPROCESSABLE_WORKFLOW_INVALID'; message: string } | null = null

  readonly port: ScheduleWorkflowPort = {
    exists: async (workflowId) => this.existsSet.has(workflowId),
    getRun: async (runId) => this.runsById.get(runId) ?? null,
    startRunForTrigger: async (request) => {
      this.started.push({ ...request })
      if (!this.existsSet.has(request.workflowId)) {
        throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${request.workflowId}" is recorded`)
      }
      if (this.failNext !== null) throw new WorkflowError(this.failNext.code, this.failNext.message)
      this.counter += 1
      const run = runShape(`r_${this.counter}`, request.workflowId, request.trigger)
      this.runsById.set(run.id, run)
      return run
    },
  }
}

class RecordingNotifications {
  readonly created: Array<{ level: string; title: string; body?: string }> = []
  private counter = 0
  create = async (input: { level: 'info' | 'success' | 'warning' | 'error'; title: string; body?: string }) => {
    this.created.push({ ...input })
    this.counter += 1
    const event: Event = {
      seq: this.counter,
      ts: new Date().toISOString(),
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
    return {
      notification: { id: `n_${this.counter}`, level: input.level, title: input.title, createdAt: event.ts },
      event,
    }
  }
}

interface Rig {
  store: FakeStorePort
  clock: FakeClock
  workflows: FakeWorkflows
  notifications: RecordingNotifications
  frames: Event[]
  service: ScheduleService
  nextId: () => string
}

function rig(): Rig {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  const workflows = new FakeWorkflows()
  const notifications = new RecordingNotifications()
  const frames: Event[] = []
  let counter = 0
  const service = new ScheduleService({
    store,
    clock,
    workflows: workflows.port,
    notifications: { create: notifications.create },
    onFrame: (event) => frames.push(event),
    generateScheduleId: () => `sc_${String(++counter).padStart(3, '0')}`,
    generateDeliveryId: () => `d_${String(counter * 10 + 1).padStart(3, '0')}`,
  })
  return {
    store,
    clock,
    workflows,
    notifications,
    frames,
    service,
    nextId: () => `sc_${String(counter + 1).padStart(3, '0')}`,
  }
}

async function createOk(service: ScheduleService, body: CreateScheduleBody): Promise<void> {
  const result = await service.createSchedule(body)
  if (!result.ok) throw new Error(`create failed: ${result.code}`)
}

/** One scheduler beat, exactly what Scheduler.tick does per due schedule. */
async function beat(service: ScheduleService, clock: FakeClock): Promise<DeliveryAudit[]> {
  const audits: DeliveryAudit[] = []
  for (const due of await service.dueSchedules(clock.now())) {
    const outcome = await service.deliver(due)
    audits.push(outcome.audit)
    await service.advanceAfterFire(due.id, clock.now())
  }
  return audits
}

describe('ScheduleService.createSchedule (校验表 + nextFireAt)', () => {
  it('E1: interval derives nextFireAt = createdAt + intervalSeconds', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: '每时报表',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: 'w_1',
      input: { path: 'a.md' },
    })
    const list = await service.listSchedules({ limit: 50 })
    expect(list.items).toHaveLength(1)
    expect(list.items[0]?.enabled).toBe(true)
    expect(list.items[0]?.nextFireAt).toBe(new Date(T0 + 3_600_000).toISOString())
    expect(clock.now()).toBe(T0)
  })

  it('E2: cron nextFireAt is the first local match after now', async () => {
    const { service, clock } = rig()
    clock.advance(2 * 60 * 60 * 1000) // local 10:00
    await createOk(service, { name: 'c', trigger: { kind: 'cron', cronExpr: '30 9 * * *' }, workflowId: 'w_1' })
    const list = await service.listSchedules({ limit: 50 })
    expect(list.items[0]?.nextFireAt).toBe(new Date(new Date(2026, 11, 4, 9, 30).getTime()).toISOString())
  })

  it('E3: weekly Monday 09:00 from Wednesday noon is the following Monday', async () => {
    const store = new FakeStorePort()
    const clock = new FakeClock(new Date(2026, 11, 2, 12, 0, 0, 0).getTime()) // Wed 2026-12-02 12:00
    const service = new ScheduleService({ store, clock, workflows: new FakeWorkflows().port })
    const result = await service.createSchedule({
      name: 'weekly',
      trigger: { kind: 'weekly', time: '09:00', weekday: 1 },
      workflowId: 'w_1',
    })
    if (!result.ok) throw new Error('create failed')
    expect(result.resource.nextFireAt).toBe(new Date(new Date(2026, 11, 7, 9, 0).getTime()).toISOString())
  })

  it('E11: intervalSeconds 30 is rejected at trigger.intervalSeconds with nothing stored', async () => {
    const { service, store } = rig()
    const error = await service
      .createSchedule({ name: 'x', trigger: { kind: 'interval', intervalSeconds: 30 }, workflowId: 'w_1' })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ScheduleError)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('INVALID_BODY')
    expect(scheduleError.details?.path).toBe('trigger.intervalSeconds')
    expect(await store.list('schedules/item/')).toHaveLength(0)
  })

  it('R2: a non-integer intervalSeconds is rejected too', async () => {
    const { service } = rig()
    const error = await service
      .createSchedule({ name: 'x', trigger: { kind: 'interval', intervalSeconds: 90.5 }, workflowId: 'w_1' })
      .catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('INVALID_BODY')
  })

  it('E12: an invalid cron lists every problem (field 0 and 1)', async () => {
    const { service } = rig()
    const error = await service
      .createSchedule({ name: 'x', trigger: { kind: 'cron', cronExpr: '61 25 * * *' }, workflowId: 'w_1' })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('INVALID_BODY')
    expect(scheduleError.details?.problems).toHaveLength(2)
    expect(scheduleError.details?.problems?.map((problem) => problem.field)).toEqual([0, 1])
    expect(scheduleError.details?.path).toBe('trigger.cronExpr')
  })

  it('E13: a wrong cron field count surfaces the count problem', async () => {
    const { service } = rig()
    const error = await service
      .createSchedule({ name: 'x', trigger: { kind: 'cron', cronExpr: '* * * *' }, workflowId: 'w_1' })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.details?.problems?.length).toBeGreaterThanOrEqual(1)
    expect(/5/.test(scheduleError.details?.problems?.[0]?.message ?? '')).toBe(true)
  })

  it('E14: a once trigger in the past is rejected at trigger.at', async () => {
    const { service } = rig()
    const error = await service
      .createSchedule({ name: 'x', trigger: { kind: 'once', at: '2026-01-01T00:00:00Z' }, workflowId: 'w_1' })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('INVALID_BODY')
    expect(scheduleError.details?.path).toBe('trigger.at')
  })

  it('R16: an unknown workflowId answers INVALID_WORKFLOW_ID without storing', async () => {
    const { service, store } = rig()
    const result = await service.createSchedule({
      name: 'x',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: 'w_missing',
    })
    expect(result).toEqual({ ok: false, code: 'INVALID_WORKFLOW_ID' })
    expect(await store.list('schedules/item/')).toHaveLength(0)
  })

  it('created disabled: no nextFireAt is projected', async () => {
    const { service } = rig()
    const result = await service.createSchedule({
      name: 'x',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: 'w_1',
      enabled: false,
    })
    if (!result.ok) throw new Error('create failed')
    expect(result.resource.enabled).toBe(false)
    expect(result.resource.nextFireAt).toBeUndefined()
  })
})

describe('ScheduleService.updateSchedule (启停, R3/R8/R9)', () => {
  it('R9: disabling drops nextFireAt; R3: re-enabling recomputes from now', async () => {
    const { service, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const disabled = await service.updateSchedule('sc_001', { enabled: false })
    expect(disabled.enabled).toBe(false)
    expect(disabled.nextFireAt).toBeUndefined()
    clock.advance(5 * 60 * 1000)
    const enabled = await service.updateSchedule('sc_001', { enabled: true })
    expect(enabled.enabled).toBe(true)
    expect(enabled.nextFireAt).toBe(new Date(clock.now() + 600_000).toISOString())
  })

  it('E4/R8: an expired once schedule cannot be re-enabled (422 code)', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: 'once',
      trigger: { kind: 'once', at: new Date(T0 + 60_000).toISOString() },
      workflowId: 'w_1',
    })
    clock.advance(60_000)
    await beat(service, clock) // fires once, expires
    const error = await service.updateSchedule('sc_001', { enabled: true }).catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('UNPROCESSABLE_SCHEDULE_EXPIRED')
  })

  it('unknown schedule id raises SCHEDULE_NOT_FOUND', async () => {
    const { service } = rig()
    const error = await service.updateSchedule('sc_none', { enabled: true }).catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('SCHEDULE_NOT_FOUND')
  })
})

describe('ScheduleService delivery (投递 + 审计)', () => {
  it('E5: a due tick starts a schedule-triggered run and writes one audit record', async () => {
    const { service, workflows, clock, store } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    clock.advance(3_600_000) // nextFireAt was 09:00
    const audits = await beat(service, clock)
    expect(audits).toHaveLength(1)
    expect(workflows.started[0]?.trigger).toBe('schedule')
    expect(workflows.started[0]?.input).toBeUndefined() // no input given → passthrough undefined
    expect(audits[0]?.outcome).toBe('started')
    expect(audits[0]?.kind).toBe('schedule')
    expect(audits[0]?.scheduleId).toBe('sc_001')
    expect(audits[0]?.workflowId).toBe('w_1')
    expect(audits[0]?.runId).toBe('r_1')
    const keys = await store.list(RUNS_AUDIT_PREFIX)
    expect(keys).toHaveLength(1)
    expect(keys[0]).toBe('runs/audit/00000000000000000001')
  })

  it('R4/E6: an overdue schedule catches up at most once', async () => {
    const { service, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    // nextFireAt = 08:10; downtime until 08:40 — the first tick delivers once.
    clock.advance(40 * 60 * 1000)
    expect(await beat(service, clock)).toHaveLength(1)
    const resumed = await service.listSchedules({ limit: 10 })
    expect(resumed.items[0]?.nextFireAt).toBe(new Date(clock.now() + 600_000).toISOString())
    // 09:41–09:49 ticks stay silent.
    clock.advance(9 * 60 * 1000)
    expect(await service.dueSchedules(clock.now())).toHaveLength(0)
    clock.advance(60 * 1000)
    expect(await beat(service, clock)).toHaveLength(1)
  })

  it('R16: a deleted workflow keeps the schedule and audits WORKFLOW_NOT_FOUND', async () => {
    const { service, workflows, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    workflows.existsSet.delete('w_1')
    clock.advance(3_600_000)
    const audits = await beat(service, clock)
    expect(audits[0]?.outcome).toBe('error')
    expect(audits[0]?.runId).toBeNull()
    expect(audits[0]?.error?.code).toBe('WORKFLOW_NOT_FOUND')
    expect((await service.listSchedules({ limit: 10 })).items).toHaveLength(1)
  })

  it('R7/E15: budget-exhausted delivery audits the error, notifies once, and fire throws', async () => {
    const { service, workflows, notifications, frames, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    workflows.failNext = { code: 'BUDGET_EXHAUSTED', message: 'the session budget is exhausted' }
    clock.advance(3_600_000)
    const audits = await beat(service, clock)
    expect(audits[0]?.outcome).toBe('error')
    expect(audits[0]?.error?.code).toBe('BUDGET_EXHAUSTED')
    expect(notifications.created).toHaveLength(1)
    expect(notifications.created[0]?.level).toBe('error')
    expect(notifications.created[0]?.title).toBe('Run failed')
    expect(frames.some((frame) => frame.type === 'notification.created')).toBe(true)
    // fire surfaces the same budget failure as a coded throw.
    const error = await service.fireSchedule('sc_001').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WorkflowError)
    expect((error as WorkflowError).code).toBe('BUDGET_EXHAUSTED')
  })

  it('R6: input validation failure audits code VALIDATION without a run', async () => {
    const { service, workflows, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    workflows.failNext = { code: 'UNPROCESSABLE_WORKFLOW_INVALID', message: 'input field "path" is required' }
    clock.advance(3_600_000)
    const audits = await beat(service, clock)
    expect(audits[0]?.outcome).toBe('error')
    expect(audits[0]?.error?.code).toBe('VALIDATION')
  })

  it('E16: a disabled schedule ticks silently; fire still delivers and leaves nextFireAt absent', async () => {
    const { service, workflows, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    await service.updateSchedule('sc_001', { enabled: false })
    clock.advance(2 * 3600 * 1000)
    expect(await beat(service, clock)).toHaveLength(0)
    expect(workflows.started).toHaveLength(0)
    const run = await service.fireSchedule('sc_001')
    expect(run.id).toBe('r_1')
    expect(run.trigger).toBe('schedule')
    expect(workflows.started).toHaveLength(1)
    const after = await service.listSchedules({ limit: 10 })
    expect(after.items[0]?.enabled).toBe(false)
    expect(after.items[0]?.nextFireAt).toBeUndefined()
    // The fire is audited.
    const deliveries = await service.listDeliveries()
    expect(deliveries.items).toHaveLength(1)
    expect(deliveries.items[0]?.outcome).toBe('started')
  })
})

describe('ScheduleService.fireSchedule misc', () => {
  it('fire on an expired once schedule throws UNPROCESSABLE_SCHEDULE_EXPIRED', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: 'once',
      trigger: { kind: 'once', at: new Date(T0 + 60_000).toISOString() },
      workflowId: 'w_1',
    })
    clock.advance(60_000)
    await beat(service, clock)
    const error = await service.fireSchedule('sc_001').catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('UNPROCESSABLE_SCHEDULE_EXPIRED')
  })

  it('unknown ids raise SCHEDULE_NOT_FOUND (fire/delete)', async () => {
    const { service } = rig()
    await expect(service.fireSchedule('sc_none')).rejects.toMatchObject({ code: 'SCHEDULE_NOT_FOUND' })
    await expect(service.deleteSchedule('sc_none')).rejects.toMatchObject({ code: 'SCHEDULE_NOT_FOUND' })
  })

  it('E4: a once schedule fires once then expires (enabled false, no nextFireAt)', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: 'once',
      trigger: { kind: 'once', at: new Date(T0 + 60_000).toISOString() },
      workflowId: 'w_1',
    })
    clock.advance(60_000)
    const audits = await beat(service, clock)
    expect(audits).toHaveLength(1)
    expect(audits[0]?.outcome).toBe('started')
    const after = (await service.listSchedules({ limit: 10 })).items[0]
    expect(after?.enabled).toBe(false)
    expect(after?.nextFireAt).toBeUndefined()
  })
})

describe('ScheduleService.deleteSchedule + listDeliveries', () => {
  it('delete removes the record; started runs are untouched', async () => {
    const { service, store } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    await service.deleteSchedule('sc_001')
    expect(await store.list('schedules/item/')).toHaveLength(0)
    expect((await service.listSchedules({ limit: 10 })).items).toHaveLength(0)
  })

  it('listDeliveries returns the audit ledger in time order with schedule filter and keyset pages', async () => {
    const { service, store, clock } = rig()
    await createOk(service, { name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    // A second schedule in the same store, delivered through a second service.
    const second = new FakeWorkflows()
    const other = new ScheduleService({
      store,
      clock,
      workflows: second.port,
      generateScheduleId: () => 'sc_002',
    })
    // Deliver three times across the two schedules via fireSchedule.
    clock.advance(60_000)
    await service.fireSchedule('sc_001')
    clock.advance(60_000)
    await service.fireSchedule('sc_001')
    await other.createSchedule({ name: 'b', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await other.fireSchedule('sc_002')

    const all = await service.listDeliveries()
    expect(all.items).toHaveLength(3)
    expect(all.items[0]?.scheduleId).toBe('sc_001')
    expect(all.items[2]?.scheduleId).toBe('sc_002')
    expect(all.items.every((item) => item.id.startsWith('d_'))).toBe(true)

    const filtered = await service.listDeliveries({ scheduleId: 'sc_002' })
    expect(filtered.items).toHaveLength(1)

    const pageOne = await service.listDeliveries({ limit: 2 })
    expect(pageOne.items).toHaveLength(2)
    expect(pageOne.nextCursor).not.toBeNull()
    const pageTwo = await service.listDeliveries({ limit: 2, cursor: pageOne.nextCursor ?? '' })
    expect(pageTwo.items).toHaveLength(1)
    expect(pageTwo.nextCursor).toBeNull()
  })
})

describe('ScheduleService persistence (R3)', () => {
  it('a restarted service resumes the persisted nextFireAt without resetting the rhythm', async () => {
    const { service, store, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 3600 }, workflowId: 'w_1' })
    clock.advance(30 * 60 * 1000) // 08:30 — half way to 09:00
    const restarted = new ScheduleService({ store, clock, workflows: new FakeWorkflows().port })
    expect(await restarted.dueSchedules(clock.now())).toHaveLength(0)
    clock.advance(30 * 60 * 1000) // 09:00 — due
    expect(await restarted.dueSchedules(clock.now())).toHaveLength(1)
  })
})

describe('ScheduleService.onRunEvent (unattended notification hookup)', () => {
  it('delegates schedule-triggered approval frames to the notification producer', async () => {
    const { service, notifications, frames } = rig()
    const frame: Event = {
      seq: 1,
      ts: new Date().toISOString(),
      sessionId: 'r_1',
      turnId: null,
      type: 'approval.requested',
      payload: { approvalId: 'a_1', callId: 'c_1', title: 'Run command', reason: 'execute', options: [] },
    }
    await service.onRunEvent(frame, 'schedule')
    expect(notifications.created).toHaveLength(1)
    expect(notifications.created[0]?.level).toBe('warning')
    expect(notifications.created[0]?.title).toBe('Approval required')
    expect(notifications.created[0]?.body).toBe('Run command')
    expect(frames).toHaveLength(1)
    // Manual and tool triggers never notify here.
    await service.onRunEvent(frame, 'manual')
    expect(notifications.created).toHaveLength(1)
  })
})
