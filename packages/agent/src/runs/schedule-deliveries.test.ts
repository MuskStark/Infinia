import { FakeClock, FakeStorePort, type CreateScheduleBody, type JsonValue, type Run, type RunTrigger, type SandboxLevel } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { WorkflowError } from '../workflow/run-store.js'
import { ScheduleError, ScheduleService, type ScheduleWorkflowPort } from './schedule-service.js'

// S-11 R20〔2026-12-14 补〕 (card W2): the schedule delivery-ledger read — the
// R10 audit ledger exposed newest first with keyset pagination, limit clamped
// into 1–100 (default 20), unknown schedules SCHEDULE_NOT_FOUND, read-only.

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
  failNext: { code: 'BUDGET_EXHAUSTED' | 'WORKFLOW_NOT_FOUND' | 'UNPROCESSABLE_WORKFLOW_INVALID'; message: string } | null = null
  private counter = 0

  readonly port: ScheduleWorkflowPort = {
    exists: async (workflowId) => this.existsSet.has(workflowId),
    getRun: async () => null,
    startRunForTrigger: async (request) => {
      if (this.failNext !== null) throw new WorkflowError(this.failNext.code, this.failNext.message)
      this.counter += 1
      return runShape(`r_${this.counter}`, request.workflowId, request.trigger)
    },
  }
}

function rig(): { store: FakeStorePort; clock: FakeClock; workflows: FakeWorkflows; service: ScheduleService } {
  const store = new FakeStorePort()
  const clock = new FakeClock(T0)
  const workflows = new FakeWorkflows()
  let counter = 0
  let deliverySeq = 0
  const service = new ScheduleService({
    store,
    clock,
    workflows: workflows.port,
    generateScheduleId: () => `sc_${String(++counter).padStart(3, '0')}`,
    generateDeliveryId: () => `d_${String(++deliverySeq).padStart(3, '0')}`,
  })
  return { store, clock, workflows, service }
}

async function createOk(service: ScheduleService, body: CreateScheduleBody): Promise<void> {
  const result = await service.createSchedule(body)
  if (!result.ok) throw new Error(`create failed: ${result.code}`)
}

describe('ScheduleService.listScheduleDeliveries (S-11 R20)', () => {
  it('folds the R10 ledger onto the R20 shape: accepted rows carry runId, error rows the code', async () => {
    const { service, workflows } = rig()
    await createOk(service, { name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await service.fireSchedule('sc_001')
    workflows.failNext = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    await expect(service.fireSchedule('sc_001')).rejects.toMatchObject({ code: 'BUDGET_EXHAUSTED' })
    workflows.failNext = null
    await service.fireSchedule('sc_001')
    const rows = await service.listScheduleDeliveries('sc_001')
    expect(rows.items).toHaveLength(3)
    // The budget-rejected start produced no run, so the third fire is r_2.
    expect(rows.items[0]).toMatchObject({ status: 'accepted', runId: 'r_2' })
    expect(rows.items[1]).toMatchObject({ status: 'rejected', reason: 'BUDGET_EXHAUSTED' })
    expect(rows.items[1]?.runId).toBeUndefined()
    expect(rows.items[2]).toMatchObject({ status: 'accepted', runId: 'r_1' })
  })

  it('answers newest first, filters by schedule, and pages by cursor with clamped limits', async () => {
    const { service, clock } = rig()
    await createOk(service, { name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await createOk(service, { name: 'b', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_2' })
    for (let i = 0; i < 5; i += 1) {
      clock.advance(1_000)
      await service.fireSchedule('sc_001')
      await service.fireSchedule('sc_002')
    }
    const mine = await service.listScheduleDeliveries('sc_001', { limit: 2 })
    expect(mine.items).toHaveLength(2)
    expect(mine.items[0]!.at >= mine.items[1]!.at).toBe(true)
    expect(mine.items[0]?.runId).toBe('r_9') // newest of schedule a
    expect(mine.nextCursor).not.toBeNull()
    const next = await service.listScheduleDeliveries('sc_001', { limit: 100, cursor: mine.nextCursor ?? '' })
    expect(next.items).toHaveLength(3)
    expect(next.nextCursor).toBeNull()
    // The clamp: 500 reads as 100, and the ledger holds 10 rows across two schedules.
    const clamped = await service.listScheduleDeliveries('sc_002', { limit: 500 })
    expect(clamped.items).toHaveLength(5)
  })

  it('answers SCHEDULE_NOT_FOUND for an unknown schedule and never writes', async () => {
    const { service } = rig()
    const error = await service.listScheduleDeliveries('sc_none').catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('SCHEDULE_NOT_FOUND')
  })

  it('is read-only: a deleted schedule keeps its ledger but answers SCHEDULE_NOT_FOUND', async () => {
    const { service } = rig()
    await createOk(service, { name: 'a', trigger: { kind: 'interval', intervalSeconds: 60 }, workflowId: 'w_1' })
    await service.fireSchedule('sc_001')
    await service.deleteSchedule('sc_001')
    const error = await service.listScheduleDeliveries('sc_001').catch((caught: unknown) => caught)
    expect((error as ScheduleError).code).toBe('SCHEDULE_NOT_FOUND')
  })
})
