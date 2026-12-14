import {
  CreateScheduleBodySchema,
  UpdateScheduleBodySchema,
  type CreateScheduleBody,
  type DeliveryList,
  type Run,
  type Schedule,
  type ScheduleList,
  type UpdateScheduleBody,
} from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'
import { invalidBody, parseDeliveryQuery, parsePageQuery } from './helpers.js'
import type { DeliveryPageQuery, PageQuery } from './helpers.js'

/**
 * Schedule routes (S-15 路由表「定时任务」域 + the S-11 additions
 * `PATCH /schedules/:id`, `POST /schedules/:id/fire` and — card W2, S-11
 * R19/R20〔2026-12-14 补〕 — the partial-update PATCH and the delivery read).
 * Routes only parse (protocol schemas), call the injected service and render;
 * the trigger validation, next-fire computation and delivery pipeline live
 * behind the seam for the implementation card (S-11 服务层). Coded domain
 * errors keep their string `code`: `INVALID_WORKFLOW_ID` 400,
 * `SCHEDULE_NOT_FOUND` 404, `UNPROCESSABLE_SCHEDULE_EXPIRED` /
 * `UNPROCESSABLE_SCHEDULE_INVALID` 422, `BUDGET_EXHAUSTED` 429.
 */

/** Body-reference failure of create (R7): the referenced workflow is unknown. */
export interface ScheduleCreateFailure {
  ok: false
  /** The route renders it as 400 with `details.path:"workflowId"`. */
  code: 'INVALID_WORKFLOW_ID'
}

/** Create answers the persisted schedule or the unknown-workflow failure. */
export type ScheduleCreateResult =
  | { ok: true; resource: Schedule }
  | ScheduleCreateFailure

/**
 * The schedule domain's service seam (S-11): the implementation card backs
 * these with the agent scheduler. `Schedule` resources carry the derived
 * read-only `nextFireAt` (S-11 下次触发) and the optional run `sandbox`.
 * Throwers use coded errors: `SCHEDULE_NOT_FOUND` 404,
 * `UNPROCESSABLE_SCHEDULE_EXPIRED` 422, `BUDGET_EXHAUSTED` 429.
 */
export interface ScheduleRoutesDeps {
  /** `GET /schedules` — R5 pagination is applied by the service. */
  listSchedules(query: PageQuery): Promise<ScheduleList>
  /**
   * `POST /schedules` — 201 with the computed `nextFireAt`. An unknown
   * `workflowId` yields the `ScheduleCreateFailure` (400 `INVALID_WORKFLOW_ID`
   * with `details.path`, R7); a `once` trigger in the past throws
   * `INVALID_BODY` at `trigger.at` (S-11 R1/E14); per-kind rules (minimum
   * interval, cron segments) are the service's 校验表 (S-11 R1).
   */
  createSchedule(body: CreateScheduleBody): Promise<ScheduleCreateResult>
  /**
   * `PATCH /schedules/:id` — the R19 partial update (S-11 R19〔2026-12-14
   * 修订〕; replaces the old `{enabled}`-only body): any of
   * name/trigger/workflowId/input/sandbox/enabled, at least one key.
   * Disabling drops `nextFireAt` (R9); re-enabling recomputes it from now
   * (R3); any change recomputes it (R19); an expired `once` schedule cannot
   * be re-enabled (`UNPROCESSABLE_SCHEDULE_EXPIRED`, R8/E4); a patched `once`
   * in the past answers `UNPROCESSABLE_SCHEDULE_INVALID`; an unknown
   * `workflowId` answers `INVALID_WORKFLOW_ID`.
   */
  updateSchedule(scheduleId: string, body: UpdateScheduleBody): Promise<Schedule>
  /**
   * `POST /schedules/:id/fire` — immediate delivery, accepted asynchronously
   * (202): one run with `trigger:"schedule"`, the audit record is written and
   * `nextFireAt` stays untouched (S-11 fire 增补). Throws
   * `SCHEDULE_NOT_FOUND`, `UNPROCESSABLE_SCHEDULE_EXPIRED` or
   * `BUDGET_EXHAUSTED` (R7).
   */
  fireSchedule(scheduleId: string): Promise<Run>
  /** `DELETE /schedules/:id` — 204; started runs are not cancelled (S-11 R9). */
  deleteSchedule(scheduleId: string): Promise<void>
  /**
   * `GET /schedules/:id/deliveries` (S-11 R20〔2026-12-14 补〕) — the R10
   * delivery ledger of one schedule, newest first, read-only; unknown
   * schedules throw `SCHEDULE_NOT_FOUND`.
   */
  listDeliveries(scheduleId: string, query: DeliveryPageQuery): Promise<DeliveryList>
}

export function registerScheduleRoutes(app: FastifyInstance, deps: ScheduleRoutesDeps): void {
  // GET /api/v1/schedules.
  app.get('/api/v1/schedules', async (request) =>
    deps.listSchedules(parsePageQuery(request.query as Record<string, unknown>)),
  )

  // POST /api/v1/schedules — 201; per-kind trigger validation happens in the
  // schema (shape) and the service (S-11 校验表: minimum interval, cron
  // segments, once-in-the-past → 400 INVALID_BODY with details.path).
  app.post('/api/v1/schedules', async (request, reply) => {
    const parsed = CreateScheduleBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const result = await deps.createSchedule(parsed.data)
    if (!result.ok) {
      throw new ApiError({
        code: result.code,
        message: 'schedule references a workflow that does not exist',
        details: { path: 'workflowId' },
      })
    }
    return reply.code(201).send(result.resource)
  })

  // PATCH /api/v1/schedules/:id — the R19 partial update (at least one key).
  app.patch('/api/v1/schedules/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateScheduleBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return deps.updateSchedule(id, parsed.data)
  })

  // GET /api/v1/schedules/:id/deliveries — the R10 ledger, newest first (R20).
  app.get('/api/v1/schedules/:id/deliveries', async (request) => {
    const { id } = request.params as { id: string }
    return deps.listDeliveries(id, parseDeliveryQuery(request.query as Record<string, unknown>))
  })

  // POST /api/v1/schedules/:id/fire — immediate delivery, 202 (S-11 E16).
  app.post('/api/v1/schedules/:id/fire', async (request, reply) => {
    const { id } = request.params as { id: string }
    return reply.code(202).send(await deps.fireSchedule(id))
  })

  // DELETE /api/v1/schedules/:id — 204; runs in flight are not cancelled.
  app.delete('/api/v1/schedules/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.deleteSchedule(id)
    return reply.code(204).send()
  })
}
