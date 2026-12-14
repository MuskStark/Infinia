import {
  LogListSchema,
  NotificationListSchema,
  UpdateStatusSchema,
  UsageBreakdownSchema,
  TranslateResultSchema,
  UsageSummarySchema,
  type LogEntry,
  type LogList,
  type MarkNotificationsReadBody,
  type Notification,
  type NotificationList,
  type UpdateStatus,
  type UsageBreakdown,
  type TranslateBody,
  type TranslateResult,
  type UsageSummary,
} from '@infinia/v2-protocol'

import { buildQuery, fetchResource, fetchVoid, type ApiContext, type PageParams, type RequestOptions } from './http.js'

/**
 * System routes (S-15 路由表「系统」域, 5 routes): notifications, logs and
 * update status/install (poll GET /updates after install, R27).
 */

export interface ListNotificationsParams extends PageParams {
  /** Omitted = all notifications. */
  unread?: boolean | undefined
}

export interface ListLogsParams extends PageParams {
  level?: string | undefined
}

/** GET /usage window: inclusive UTC days, `YYYY-MM-DD`. */
export interface GetUsageParams {
  from?: string | undefined
  to?: string | undefined
}

export function createSystemApi(ctx: ApiContext) {
  return {
    /** GET /notifications. */
    listNotifications(
      params: ListNotificationsParams = {},
      options: RequestOptions = {},
    ): Promise<{ items: Notification[]; nextCursor: string | null }> {
      return fetchResource(
        ctx,
        NotificationListSchema,
        'GET',
        '/api/v1/notifications',
        {
          query: buildQuery({
            unread: params.unread,
            cursor: params.cursor,
            limit: params.limit,
          }),
        },
        options.signal,
      )
    },

    /** POST /notifications/read — omit `ids` to read everything (R26). */
    markNotificationsRead(body: MarkNotificationsReadBody = {}, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(ctx, 'POST', '/api/v1/notifications/read', { body }, options.signal)
    },

    /** GET /logs. */
    listLogs(
      params: ListLogsParams = {},
      options: RequestOptions = {},
    ): Promise<{ items: LogEntry[]; nextCursor: string | null }> {
      return fetchResource(
        ctx,
        LogListSchema,
        'GET',
        '/api/v1/logs',
        {
          query: buildQuery({
            level: params.level,
            cursor: params.cursor,
            limit: params.limit,
          }),
        },
        options.signal,
      )
    },

    /** GET /updates — poll here after install (R27). */
    getUpdateStatus(options: RequestOptions = {}): Promise<UpdateStatus> {
      return fetchResource(ctx, UpdateStatusSchema, 'GET', '/api/v1/updates', {}, options.signal)
    },

    /** POST /updates/install — 202 accepted; 409 without an update (R27). */
    installUpdate(options: RequestOptions = {}): Promise<UpdateStatus> {
      return fetchResource(ctx, UpdateStatusSchema, 'POST', '/api/v1/updates/install', {}, options.signal)
    },

    /** POST /translate — one text through the 翻译模型 → 快速模型 → 默认模型 chain (specs/settings R43). */
    translateText(body: TranslateBody, options: RequestOptions = {}): Promise<TranslateResult> {
      return fetchResource(ctx, TranslateResultSchema, 'POST', '/api/v1/translate', { body }, options.signal)
    },

    /** GET /usage/breakdown — day × model and per-session totals over the window (S-15 R41b). */
    getUsageBreakdown(params: GetUsageParams = {}, options: RequestOptions = {}): Promise<UsageBreakdown> {
      return fetchResource(
        ctx,
        UsageBreakdownSchema,
        'GET',
        '/api/v1/usage/breakdown',
        {
          query: buildQuery({
            from: params.from,
            to: params.to,
          }),
        },
        options.signal,
      )
    },

    /** GET /usage — per-day / per-model token totals over the window. */
    getUsage(params: GetUsageParams = {}, options: RequestOptions = {}): Promise<UsageSummary> {
      return fetchResource(
        ctx,
        UsageSummarySchema,
        'GET',
        '/api/v1/usage',
        {
          query: buildQuery({
            from: params.from,
            to: params.to,
          }),
        },
        options.signal,
      )
    },
  }
}

export type SystemApi = ReturnType<typeof createSystemApi>
