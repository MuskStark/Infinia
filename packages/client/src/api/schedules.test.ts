import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Schedule routes: list, create (weekly trigger with per-kind required fields),
// delete, and the INVALID_WORKFLOW_ID body error.

const SCHEDULE = {
  id: 'sch_1',
  name: '每周例会准备',
  trigger: { kind: 'weekly', time: '09:00', weekday: 1 },
  workflowId: 'w_1',
  input: { topic: '周报' },
  enabled: true,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('schedules api', () => {
  it('lists schedules', async () => {
    const { api } = withApi(() => jsonResponse(200, { items: [SCHEDULE], nextCursor: null }))
    const list = await api.schedules.listSchedules({ cursor: 'c1', limit: 10 })
    expect(list.items[0]!.trigger).toEqual({ kind: 'weekly', time: '09:00', weekday: 1 })
    expect(list.nextCursor).toBeNull()
  })

  it('creates a schedule with the trigger object', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, SCHEDULE))
    const create = {
      name: '每周例会准备',
      trigger: { kind: 'weekly', time: '09:00', weekday: 1 } as const,
      workflowId: 'w_1',
      input: { topic: '周报' },
      enabled: true,
    }
    const created = await api.schedules.createSchedule(create)
    expect(created.enabled).toBe(true)
    expect(created.id).toBe('sch_1')
    // The create body carries no server-assigned id.
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual(create)
  })

  it('reports INVALID_WORKFLOW_ID for an unknown workflow (route table)', async () => {
    const { api } = withApi(() =>
      envelopeError(400, 'INVALID_WORKFLOW_ID', 'workflow missing', { path: 'workflowId' }),
    )
    await expect(
      api.schedules.createSchedule({
        name: 's',
        trigger: { kind: 'daily', time: '09:00' },
        workflowId: 'w_missing',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_WORKFLOW_ID' })
  })

  it('deletes a schedule with 204', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.schedules.deleteSchedule('sch_1')).resolves.toBeUndefined()
    expect(requests[0]!.url.pathname).toBe('/api/v1/schedules/sch_1')
  })

  it('disables a schedule via PATCH and drops the derived nextFireAt (S-11 R9)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { ...SCHEDULE, enabled: false }))
    const updated = await api.schedules.updateSchedule('sch_1', { enabled: false })
    expect(updated.enabled).toBe(false)
    expect(updated.nextFireAt).toBeUndefined()
    expect(requests[0]!.method).toBe('PATCH')
    expect(requests[0]!.url.pathname).toBe('/api/v1/schedules/sch_1')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ enabled: false })
  })

  it('reports UNPROCESSABLE_SCHEDULE_EXPIRED when re-enabling a fired once schedule (S-11 R8)', async () => {
    const { api } = withApi(() =>
      envelopeError(422, 'UNPROCESSABLE_SCHEDULE_EXPIRED', 'once schedule has already fired'),
    )
    await expect(api.schedules.updateSchedule('sch_1', { enabled: true })).rejects.toMatchObject({
      status: 422,
      code: 'UNPROCESSABLE_SCHEDULE_EXPIRED',
    })
  })

  it('fires a schedule immediately and accepts the run with 202 (S-11 E16)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(202, {
        id: 'r_9',
        workflowId: 'w_1',
        status: 'running',
        trigger: 'schedule',
        steps: [],
        startedAt: '2026-12-03T08:00:00Z',
      }),
    )
    const run = await api.schedules.fireSchedule('sch_1')
    expect(run.id).toBe('r_9')
    expect(run.trigger).toBe('schedule')
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/schedules/sch_1/fire')
  })

  it('reports SCHEDULE_NOT_FOUND when firing an unknown id', async () => {
    const { api } = withApi(() => envelopeError(404, 'SCHEDULE_NOT_FOUND', 'no such schedule'))
    await expect(api.schedules.fireSchedule('sch_missing')).rejects.toMatchObject({
      status: 404,
      code: 'SCHEDULE_NOT_FOUND',
    })
  })

  it('PATCHes a partial update: only the given fields travel (S-11 R19)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, { ...SCHEDULE, name: '改名' }))
    const updated = await api.schedules.updateSchedule('sch_1', { name: '改名' })
    expect(updated.name).toBe('改名')
    expect(requests[0]!.method).toBe('PATCH')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ name: '改名' })
  })

  it('lists the delivery ledger newest first with cursor and limit (S-11 R20)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, {
        items: [
          { id: 'd_2', at: '2026-12-03T10:00:00Z', status: 'rejected', reason: 'BUDGET_EXHAUSTED' },
          { id: 'd_1', at: '2026-12-03T09:00:00Z', status: 'accepted', runId: 'r_1' },
        ],
        nextCursor: null,
      }),
    )
    const page = await api.schedules.deliveries('sch_1', { limit: 2 })
    expect(page.items[0]!.status).toBe('rejected')
    expect(page.items[1]!.runId).toBe('r_1')
    expect(requests[0]!.url.pathname).toBe('/api/v1/schedules/sch_1/deliveries')
    expect(requests[0]!.url.searchParams.get('limit')).toBe('2')
  })

  it('reports SCHEDULE_NOT_FOUND for the delivery ledger of an unknown schedule', async () => {
    const { api } = withApi(() => envelopeError(404, 'SCHEDULE_NOT_FOUND', 'no such schedule'))
    await expect(api.schedules.deliveries('sch_missing')).rejects.toMatchObject({
      status: 404,
      code: 'SCHEDULE_NOT_FOUND',
    })
  })
})
