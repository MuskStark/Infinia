import { FakeClock, FakeStorePort, type CreateScheduleBody, type JsonValue, type Run, type RunTrigger, type SandboxLevel } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { WorkflowError } from '../workflow/run-store.js'
import { ScheduleError, ScheduleService, type ScheduleWorkflowPort } from './schedule-service.js'

// S-11 R19〔2026-12-14 修订〕 (card W2): the schedule partial update — any of
// name/trigger/workflowId/input/sandbox/enabled, absent fields keep their
// values, any change recomputes `nextFireAt` from now; a patched `once` in
// the past answers UNPROCESSABLE_SCHEDULE_INVALID, an unknown workflowId
// INVALID_WORKFLOW_ID, and the R8/E4 expired gate stays. Enable/disable-only
// patches keep their R3/R9 semantics (the pre-R19 tests in
// schedule-service.test.ts keep passing against the same method).

/** Spec E1's create moment: local 2026-12-03 08:00. */
const T0 = new Date(2026, 11, 3, 8, 0, 0, 0).getTime()

function runShape(id: string, workflowId: string, trigger: RunTrigger): Run {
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
  readonly existsSet = new Set<string>(['w_1', 'w_2'])
  readonly started: Array<{ workflowId: string; input?: JsonValue; sandbox?: SandboxLevel; trigger: RunTrigger }> = []
  private counter = 0

  readonly port: ScheduleWorkflowPort = {
    exists: async (workflowId) => this.existsSet.has(workflowId),
    getRun: async () => null,
    startRunForTrigger: async (request) => {
      this.started.push({ ...request })
      this.counter += 1
      return runShape(`r_${this.counter}`, request.workflowId, request.trigger)
    },
  }
}

interface Rig {
  store: FakeStorePort
  clock: FakeClock
  service: ScheduleService
}

function rig(): Rig {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  let counter = 0
  const service = new ScheduleService({
    store,
    clock,
    workflows: new FakeWorkflows().port,
    generateScheduleId: () => `sc_${String(++counter).padStart(3, '0')}`,
    generateDeliveryId: () => `d_${counter}`,
  })
  return { store, clock, service }
}

async function createOk(service: ScheduleService, body: CreateScheduleBody): Promise<void> {
  const result = await service.createSchedule(body)
  if (!result.ok) throw new Error(`create failed: ${result.code}`)
}

describe('ScheduleService.updateSchedule — R19 partial update', () => {
  it('renames without touching anything else, and recomputes nextFireAt from now', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: '旧名',
      trigger: { kind: 'interval', intervalSeconds: 600 },
      workflowId: 'w_1',
      input: { path: 'a.md' },
    })
    clock.advance(120_000)
    const updated = await service.updateSchedule('sc_001', { name: '新名' })
    expect(updated.name).toBe('新名')
    expect(updated.workflowId).toBe('w_1')
    expect(updated.input).toEqual({ path: 'a.md' })
    expect(updated.enabled).toBe(true)
    // R19: 任何一项变更后重算 nextFireAt — from the patch moment.
    expect(updated.nextFireAt).toBe(new Date(T0 + 120_000 + 600_000).toISOString())
  })

  it('keeps absent input/sandbox, replaces present ones', async () => {
    const { service } = rig()
    await createOk(service, {
      name: 'x',
      trigger: { kind: 'interval', intervalSeconds: 600 },
      workflowId: 'w_1',
      input: { path: 'a.md' },
      sandbox: 'read-only',
    })
    const updated = await service.updateSchedule('sc_001', { input: { path: 'b.md' } })
    expect(updated.input).toEqual({ path: 'b.md' })
    expect(updated.sandbox).toBe('read-only')
    const renamed = await service.updateSchedule('sc_001', { name: 'y' })
    expect(renamed.input).toEqual({ path: 'b.md' })
  })

  it('a patched once trigger in the future moves the beat to its at (R19)', async () => {
    const { service } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const at = new Date(T0 + 5 * 60_000).toISOString()
    const updated = await service.updateSchedule('sc_001', { trigger: { kind: 'once', at } })
    expect(updated.trigger).toEqual({ kind: 'once', at })
    expect(updated.nextFireAt).toBe(at)
  })

  it('a patched once trigger in the past answers UNPROCESSABLE_SCHEDULE_INVALID (R19)', async () => {
    const { service, store } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const error = await service
      .updateSchedule('sc_001', { trigger: { kind: 'once', at: new Date(T0 - 1_000).toISOString() } })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('UNPROCESSABLE_SCHEDULE_INVALID')
    expect(scheduleError.details?.path).toBe('trigger.at')
    expect((await store.get('schedules/item/sc_001')) !== null).toBe(true)
  })

  it('a patched trigger failing the 校验表 answers INVALID_BODY (interval < 60)', async () => {
    const { service } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const error = await service
      .updateSchedule('sc_001', { trigger: { kind: 'interval', intervalSeconds: 30 } })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('INVALID_BODY')
    expect(scheduleError.details?.path).toBe('trigger.intervalSeconds')
  })

  it('an unknown workflowId answers INVALID_WORKFLOW_ID (R16/R19)', async () => {
    const { service } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const error = await service
      .updateSchedule('sc_001', { workflowId: 'w_missing' })
      .catch((caught: unknown) => caught)
    const scheduleError = error as ScheduleError
    expect(scheduleError.code).toBe('INVALID_WORKFLOW_ID')
    expect(scheduleError.details?.path).toBe('workflowId')
    // The stored schedule still references the old workflow.
    const list = await service.listSchedules({ limit: 10 })
    expect(list.items[0]?.workflowId).toBe('w_1')
  })

  it('an unknown schedule id answers SCHEDULE_NOT_FOUND', async () => {
    const { service } = rig()
    const error = await service
      .updateSchedule('sc_none', { name: 'x' })
      .catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('SCHEDULE_NOT_FOUND')
  })

  it('enabling a fired once schedule still refuses with UNPROCESSABLE_SCHEDULE_EXPIRED (R8/E4)', async () => {
    const { service, clock } = rig()
    await createOk(service, {
      name: 'once',
      trigger: { kind: 'once', at: new Date(T0 + 60_000).toISOString() },
      workflowId: 'w_1',
    })
    clock.advance(60_000)
    // Fire once (the scheduler beat), then attempt the re-enable.
    for (const due of await service.dueSchedules(clock.now())) {
      await service.deliver(due)
      await service.advanceAfterFire(due.id, clock.now())
    }
    const error = await service
      .updateSchedule('sc_001', { enabled: true })
      .catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('UNPROCESSABLE_SCHEDULE_EXPIRED')
  })

  it('a disabled schedule takes config changes but gains no nextFireAt; re-enabling recomputes', async () => {
    const { service } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    await service.updateSchedule('sc_001', { enabled: false })
    const renamed = await service.updateSchedule('sc_001', { name: '停用中的改名' })
    expect(renamed.enabled).toBe(false)
    expect(renamed.nextFireAt).toBeUndefined()
    const reEnabled = await service.updateSchedule('sc_001', {
      enabled: true,
      trigger: { kind: 'interval', intervalSeconds: 120 },
    })
    expect(reEnabled.enabled).toBe(true)
    expect(reEnabled.nextFireAt).toBe(new Date(T0 + 120_000).toISOString())
  })

  it('a no-op patch (identical values) returns the schedule unchanged', async () => {
    const { service, clock } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const before = await service.updateSchedule('sc_001', { enabled: true })
    expect(before.nextFireAt).toBe(new Date(T0 + 600_000).toISOString())
    clock.advance(30_000)
    // {enabled:true} on an already-enabled schedule changes nothing (R3 stays put).
    const after = await service.updateSchedule('sc_001', { enabled: true })
    expect(after.nextFireAt).toBe(new Date(T0 + 600_000).toISOString())
  })

  it('a cron patch recomputes the beat per the expression (E2 semantics)', async () => {
    const { service } = rig()
    await createOk(service, { name: 'x', trigger: { kind: 'interval', intervalSeconds: 600 }, workflowId: 'w_1' })
    const updated = await service.updateSchedule('sc_001', { trigger: { kind: 'cron', cronExpr: '30 9 * * *' } })
    expect(updated.nextFireAt).toBe(new Date(new Date(2026, 11, 3, 9, 30).getTime()).toISOString())
  })
})
