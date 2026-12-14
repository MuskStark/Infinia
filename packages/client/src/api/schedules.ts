import {
  DeliveryListSchema,
  RunSchema,
  ScheduleListSchema,
  ScheduleSchema,
  type CreateScheduleBody,
  type DeliveryList,
  type Run,
  type Schedule,
  type ScheduleList,
  type UpdateScheduleBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * Schedule routes (S-15 路由表「定时任务」域 + the S-11 additions): list,
 * create, the R19 partial-update PATCH, immediate delivery via
 * `POST /schedules/:id/fire`, delete and the R20 delivery read.
 */
export function createSchedulesApi(ctx: ApiContext) {
  return {
    /** GET /schedules — resources carry the derived read-only `nextFireAt`. */
    listSchedules(
      params: PageParams = {},
      options: RequestOptions = {},
    ): Promise<ScheduleList> {
      return fetchResource(
        ctx,
        ScheduleListSchema,
        'GET',
        '/api/v1/schedules',
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },

    /** POST /schedules — 400 INVALID_WORKFLOW_ID for unknown workflows. */
    createSchedule(body: CreateScheduleBody, options: RequestOptions = {}): Promise<Schedule> {
      return fetchResource(ctx, ScheduleSchema, 'POST', '/api/v1/schedules', { body }, options.signal)
    },

    /**
     * PATCH /schedules/:id — the R19 partial update (S-11 R19〔2026-12-14
     * 修订〕): any of name/trigger/workflowId/input/sandbox/enabled, at least
     * one key; every change recomputes `nextFireAt`. Disabling drops it
     * (R9); re-enabling recomputes it; a fired `once` schedule answers 422
     * UNPROCESSABLE_SCHEDULE_EXPIRED (S-11 R8/E4), a past `once` trigger 422
     * UNPROCESSABLE_SCHEDULE_INVALID (R19).
     */
    updateSchedule(id: string, body: UpdateScheduleBody, options: RequestOptions = {}): Promise<Schedule> {
      return fetchResource(
        ctx,
        ScheduleSchema,
        'PATCH',
        `/api/v1/schedules/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    /**
     * POST /schedules/:id/fire — immediate delivery, 202 with the run
     * (`trigger:"schedule"`); the rhythm (`nextFireAt`) is untouched (S-11).
     */
    fireSchedule(id: string, options: RequestOptions = {}): Promise<Run> {
      return fetchResource(
        ctx,
        RunSchema,
        'POST',
        `/api/v1/schedules/${encodeURIComponent(id)}/fire`,
        {},
        options.signal,
      )
    },

    deleteSchedule(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/schedules/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /**
     * GET /schedules/:id/deliveries — the R10 ledger of one schedule, newest
     * first, `limit` 1–100 (default 20); read-only (S-11 R20〔2026-12-14 补〕).
     */
    deliveries(id: string, params: PageParams = {}, options: RequestOptions = {}): Promise<DeliveryList> {
      return fetchResource(
        ctx,
        DeliveryListSchema,
        'GET',
        `/api/v1/schedules/${encodeURIComponent(id)}/deliveries`,
        { query: buildQuery({ cursor: params.cursor, limit: params.limit }) },
        options.signal,
      )
    },
  }
}

export type SchedulesApi = ReturnType<typeof createSchedulesApi>
