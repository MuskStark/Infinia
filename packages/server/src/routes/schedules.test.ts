import Fastify from 'fastify'

import { describe, expect, it } from 'vitest'

import type {
  CreateScheduleBody,
  Delivery,
  DeliveryList,
  Run,
  Schedule,
  ScheduleList,
  UpdateScheduleBody,
} from '@infinia/v2-protocol'

import { installErrorHandler } from '../errors.js'
import { registerScheduleRoutes } from './schedules.js'
import type { DeliveryPageQuery, PageQuery } from './helpers.js'
import type { ScheduleRoutesDeps } from './schedules.js'

/**
 * S-15 route contract for the schedule domain plus the S-11 additions
 * (`PATCH /schedules/:id` — the R19 partial update, `POST
 * /schedules/:id/fire`, `GET /schedules/:id/deliveries` — R20): one positive
 * and one negative example per route, including the expired `once` rule
 * (S-11 R8/E4) and the budget-exhausted delivery.
 */

function schedule(id = 'sc_1', overrides: Partial<Schedule> = {}): Schedule {
  return {
    id,
    name: '每日备份',
    trigger: { kind: 'daily', time: '09:00' },
    workflowId: 'w_1',
    sandbox: 'read-only',
    nextFireAt: '2026-12-04T01:00:00Z',
    input: { topic: '周报' },
    enabled: true,
    ...overrides,
  }
}

const FIRED_RUN: Run = {
  id: 'r_new',
  workflowId: 'w_1',
  status: 'running',
  sandbox: 'read-only',
  trigger: 'schedule',
  input: { topic: '周报' },
  steps: [],
  startedAt: '2026-12-03T08:00:00Z',
}

/** Two ledger rows of sc_1, newest first (the R20 wire shape). */
const DELIVERIES: Delivery[] = [
  { id: 'd_002', at: '2026-12-03T10:00:00Z', status: 'rejected', reason: 'BUDGET_EXHAUSTED' },
  { id: 'd_001', at: '2026-12-03T09:00:00Z', status: 'accepted', runId: 'r_new' },
]

interface FakeState {
  schedules: Schedule[]
  /** Queued coded error for the next mutating call. */
  failWith: { code: string; message: string } | null
  lastCreateBody: CreateScheduleBody | undefined
  firedCount: number
  /** The delivery ledger rows the fake serves, newest first. */
  deliveries: Delivery[]
}

function throwIfFailed(state: FakeState): void {
  if (state.failWith === null) return
  const failure = state.failWith
  state.failWith = null
  throw Object.assign(new Error(failure.message), { code: failure.code })
}

function fakeDeps(state: FakeState): ScheduleRoutesDeps {
  return {
    listSchedules: async (query: PageQuery): Promise<ScheduleList> => {
      const start = query.cursor === undefined ? 0 : state.schedules.findIndex((s) => s.id === query.cursor) + 1
      const page = state.schedules.slice(start, start + query.limit)
      const last = page[page.length - 1]
      return {
        items: page,
        nextCursor: start + query.limit < state.schedules.length && last !== undefined ? last.id : null,
      }
    },
    createSchedule: async (body: CreateScheduleBody) => {
      state.lastCreateBody = body
      if (state.failWith?.code === 'INVALID_WORKFLOW_ID') {
        state.failWith = null
        return { ok: false as const, code: 'INVALID_WORKFLOW_ID' as const }
      }
      throwIfFailed(state)
      const created: Schedule = {
        id: `sc_${state.schedules.length + 1}`,
        name: body.name,
        trigger: body.trigger,
        workflowId: body.workflowId,
        input: body.input,
        ...(body.sandbox === undefined ? {} : { sandbox: body.sandbox }),
        nextFireAt: '2026-12-04T01:00:00Z',
        enabled: body.enabled ?? true,
      }
      state.schedules.push(created)
      return { ok: true as const, resource: created }
    },
    updateSchedule: async (scheduleId: string, body: UpdateScheduleBody) => {
      throwIfFailed(state)
      const found = state.schedules.find((s) => s.id === scheduleId)
      if (found === undefined) {
        throw Object.assign(new Error(`schedule '${scheduleId}' does not exist`), { code: 'SCHEDULE_NOT_FOUND' })
      }
      // R19 partial update: absent fields keep their stored values; enabled
      // patches recompute (R3) or drop (R9) the next fire time.
      if (body.name !== undefined) found.name = body.name
      if (body.trigger !== undefined) found.trigger = body.trigger
      if (body.workflowId !== undefined) found.workflowId = body.workflowId
      if (body.input !== undefined) found.input = body.input
      if (body.sandbox !== undefined) found.sandbox = body.sandbox
      if (body.enabled !== undefined) {
        found.enabled = body.enabled
        if (body.enabled) found.nextFireAt = '2026-12-03T09:30:00Z'
        else delete found.nextFireAt
      }
      return found
    },
    fireSchedule: async (scheduleId: string) => {
      throwIfFailed(state)
      const found = state.schedules.find((s) => s.id === scheduleId)
      if (found === undefined) {
        throw Object.assign(new Error(`schedule '${scheduleId}' does not exist`), { code: 'SCHEDULE_NOT_FOUND' })
      }
      state.firedCount += 1
      return FIRED_RUN
    },
    deleteSchedule: async (scheduleId: string) => {
      throwIfFailed(state)
      const index = state.schedules.findIndex((s) => s.id === scheduleId)
      if (index === -1) {
        throw Object.assign(new Error(`schedule '${scheduleId}' does not exist`), { code: 'SCHEDULE_NOT_FOUND' })
      }
      state.schedules.splice(index, 1)
    },
    listDeliveries: async (scheduleId: string, query: DeliveryPageQuery): Promise<DeliveryList> => {
      throwIfFailed(state)
      if (state.schedules.every((s) => s.id !== scheduleId)) {
        throw Object.assign(new Error(`schedule '${scheduleId}' does not exist`), { code: 'SCHEDULE_NOT_FOUND' })
      }
      const limit = query.limit ?? 20
      const start = query.cursor === undefined ? 0 : Math.max(0, state.deliveries.findIndex((d) => d.id === query.cursor))
      const page = state.deliveries.slice(start, start + limit)
      const last = page[page.length - 1]
      return {
        items: page,
        nextCursor: start + page.length < state.deliveries.length && last !== undefined ? last.id : null,
      }
    },
  }
}

function appWith(state: FakeState): ReturnType<typeof Fastify> {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  registerScheduleRoutes(app, fakeDeps(state))
  return app
}

function seedState(): FakeState {
  return { schedules: [schedule()], failWith: null, lastCreateBody: undefined, firedCount: 0, deliveries: DELIVERIES }
}

describe('schedule routes (S-15 定时任务 + S-11 增补)', () => {
  it('GET /api/v1/schedules lists schedules with the derived nextFireAt and sandbox', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/schedules' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as ScheduleList
    expect(body.items[0]).toMatchObject({ id: 'sc_1', nextFireAt: '2026-12-04T01:00:00Z', sandbox: 'read-only' })
    expect(body.nextCursor).toBeNull()
  })

  it('GET with a malformed limit answers 400 INVALID_QUERY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/schedules?limit=many' })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })

  it('POST /api/v1/schedules creates a schedule with 201 and forwards the body', async () => {
    const state = seedState()
    const app = appWith(state)
    const create: CreateScheduleBody = {
      name: '每小时巡检',
      trigger: { kind: 'interval', intervalSeconds: 3600 },
      workflowId: 'w_1',
      sandbox: 'workspace-write',
    }
    const res = await app.inject({ method: 'POST', url: '/api/v1/schedules', payload: create })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ id: 'sc_2', enabled: true, sandbox: 'workspace-write' })
    expect(state.lastCreateBody).toEqual(create)
  })

  it('POST with a trigger missing its per-kind field answers 400 INVALID_BODY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: { name: 'x', trigger: { kind: 'interval' }, workflowId: 'w_1' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'trigger.intervalSeconds' } } })
  })

  it('POST referencing an unknown workflow answers 400 INVALID_WORKFLOW_ID (R7)', async () => {
    const state = seedState()
    state.failWith = { code: 'INVALID_WORKFLOW_ID', message: 'workflow missing' }
    const app = appWith(state)
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: { name: 'x', trigger: { kind: 'daily', time: '09:00' }, workflowId: 'w_missing' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_WORKFLOW_ID', details: { path: 'workflowId' } } })
  })

  it('PATCH /api/v1/schedules/:id disables a schedule and drops nextFireAt (S-11 R9/E16)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: { enabled: false } })
    expect(res.statusCode).toBe(200)
    const body = res.json() as Schedule
    expect(body.enabled).toBe(false)
    expect(body.nextFireAt).toBeUndefined()
    expect(state.schedules[0]?.enabled).toBe(false)
  })

  it('PATCH re-enabling recomputes the next fire time (S-11 R3)', async () => {
    const state = seedState()
    state.schedules[0] = schedule('sc_1', { enabled: false })
    const app = appWith(state)
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: { enabled: true } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ enabled: true, nextFireAt: '2026-12-03T09:30:00Z' })
  })

  it('PATCH on an expired once schedule answers 422 UNPROCESSABLE_SCHEDULE_EXPIRED (S-11 R8/E4)', async () => {
    const state = seedState()
    state.failWith = { code: 'UNPROCESSABLE_SCHEDULE_EXPIRED', message: 'once schedule has already fired' }
    const app = appWith(state)
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: { enabled: true } })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: 'UNPROCESSABLE_SCHEDULE_EXPIRED' } })
  })

  it('PATCH with an invalid body answers 400 INVALID_BODY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: { enabled: 'yes' } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY', details: { path: 'enabled' } } })
  })

  it('PATCH an unknown id answers 404 SCHEDULE_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_missing', payload: { enabled: true } })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SCHEDULE_NOT_FOUND' } })
  })

  it('PATCH renames a schedule without touching the rest (S-11 R19 partial update)', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: { name: '改名' } })
    expect(res.statusCode).toBe(200)
    const body = res.json() as Schedule
    expect(body.name).toBe('改名')
    // Absent fields keep their stored values.
    expect(body.trigger).toEqual({ kind: 'daily', time: '09:00' })
    expect(body.enabled).toBe(true)
    expect(state.schedules[0]?.name).toBe('改名')
  })

  it('PATCH with an empty body answers 400 INVALID_BODY (at least one key, R19)', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/schedules/sc_1', payload: {} })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_BODY' } })
  })

  it('PATCH a once trigger in the past answers 422 UNPROCESSABLE_SCHEDULE_INVALID (R19)', async () => {
    const state = seedState()
    state.failWith = { code: 'UNPROCESSABLE_SCHEDULE_INVALID', message: 'trigger.at is already in the past' }
    const app = appWith(state)
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/schedules/sc_1',
      payload: { trigger: { kind: 'once', at: '2026-12-01T00:00:00Z' } },
    })
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: 'UNPROCESSABLE_SCHEDULE_INVALID' } })
  })

  it('GET /api/v1/schedules/:id/deliveries lists the ledger newest first (S-11 R20)', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/schedules/sc_1/deliveries?limit=1' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as DeliveryList
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ id: 'd_002', status: 'rejected', reason: 'BUDGET_EXHAUSTED' })
    expect(body.nextCursor).toBe('d_002')
  })

  it('GET deliveries on an unknown schedule answers 404 SCHEDULE_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/schedules/sc_missing/deliveries' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SCHEDULE_NOT_FOUND' } })
  })

  it('GET deliveries with a malformed limit answers 400 INVALID_QUERY', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'GET', url: '/api/v1/schedules/sc_1/deliveries?limit=many' })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toMatchObject({ error: { code: 'INVALID_QUERY' } })
  })

  it('POST /api/v1/schedules/:id/fire delivers one run with 202 (S-11 增补)', async () => {
    const state = seedState()
    const before = state.schedules[0]?.nextFireAt
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/schedules/sc_1/fire' })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toMatchObject({ id: 'r_new', trigger: 'schedule' })
    expect(state.firedCount).toBe(1)
    // An immediate fire never moves the rhythm (S-11: 不改 nextFireAt、不计入节奏).
    expect(state.schedules[0]?.nextFireAt).toBe(before)
  })

  it('POST fire on an unknown id answers 404 SCHEDULE_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'POST', url: '/api/v1/schedules/sc_missing/fire' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SCHEDULE_NOT_FOUND' } })
  })

  it('POST fire past the budget answers 429 BUDGET_EXHAUSTED (S-11 R7)', async () => {
    const state = seedState()
    state.failWith = { code: 'BUDGET_EXHAUSTED', message: 'budget used up' }
    const app = appWith(state)
    const res = await app.inject({ method: 'POST', url: '/api/v1/schedules/sc_1/fire' })
    expect(res.statusCode).toBe(429)
    expect(res.json()).toMatchObject({ error: { code: 'BUDGET_EXHAUSTED' } })
  })

  it('DELETE /api/v1/schedules/:id removes the schedule with 204', async () => {
    const state = seedState()
    const app = appWith(state)
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/schedules/sc_1' })
    expect(res.statusCode).toBe(204)
    expect(res.body).toBe('')
    expect(state.schedules).toHaveLength(0)
  })

  it('DELETE an unknown id answers 404 SCHEDULE_NOT_FOUND', async () => {
    const app = appWith(seedState())
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/schedules/sc_missing' })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ error: { code: 'SCHEDULE_NOT_FOUND' } })
  })
})
