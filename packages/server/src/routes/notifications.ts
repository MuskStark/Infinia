import {
  MarkNotificationsReadBodySchema,
  type Notification,
} from '@infinia/v2-protocol'
import type { FastifyInstance, FastifyReply } from 'fastify'

import { ApiError } from '../errors.js'
import { codedToApiError } from './settings.js'

/**
 * Notification routes (S-15 路由表「系统」的通知两行; spec S-14 rules R8–R11,
 * examples E10–E15). `GET` supports the unread filter and opaque keyset
 * pagination; `POST /notifications/read` marks ids — or everything when `ids`
 * is omitted (S-15 R26) — and answers 204 without a body. The route table
 * defines no error codes for `GET`, so query parsing is lenient: invalid
 * values fall back to the defaults instead of failing. The service arrives
 * through this structural interface — the composition root passes the agent's
 * `NotificationService`.
 */

/** One list page (S-15 R3/R5): newest first, opaque cursor, `null` = end. */
export interface NotificationPage {
  items: Notification[]
  nextCursor: string | null
}

/** What the notification domain needs from the service (S-14 接口 table). */
export interface NotificationRouteDeps {
  list(query: {
    unread?: boolean | undefined
    cursor?: string | undefined
    limit?: number | undefined
  }): Promise<NotificationPage>
  markRead(body: { ids?: string[] | undefined }): Promise<void>
}

interface QueryShape {
  unread?: string | string[]
  cursor?: string | string[]
  limit?: string | string[]
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/** `unread` accepts only `true`/`false`; anything else reads as absent (R9). */
function parseUnread(raw: string | undefined): boolean | undefined {
  if (raw === 'true') return true
  if (raw === 'false') return false
  return undefined
}

/** Invalid or non-finite limits fall back to the service's clamping (R5/R9). */
function parseLimit(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

export function registerNotificationsRoutes(app: FastifyInstance, service: NotificationRouteDeps): void {
  app.get('/api/v1/notifications', async (request) => {
    const query = request.query as QueryShape
    const unread = parseUnread(firstValue(query.unread))
    const cursor = firstValue(query.cursor)
    const limit = parseLimit(firstValue(query.limit))
    return service.list({
      ...(unread === undefined ? {} : { unread }),
      ...(cursor === undefined || cursor === '' ? {} : { cursor }),
      ...(limit === undefined ? {} : { limit }),
    })
  })

  app.post('/api/v1/notifications/read', async (request, reply: FastifyReply) => {
    const parsed = MarkNotificationsReadBodySchema.safeParse(request.body)
    if (!parsed.success) {
      // E15: one offending field per failure; `details.path` points at it.
      const issue = parsed.error.issues[0]
      const rawPath = issue === undefined ? [] : issue.path
      const path = rawPath.map((segment) => String(segment)).join('.')
      throw new ApiError({
        code: 'INVALID_BODY',
        message: 'notification read body has an invalid field',
        ...(path === '' ? {} : { details: { path } }),
      })
    }
    try {
      await service.markRead(parsed.data)
    } catch (error) {
      throw codedToApiError(error)
    }
    return reply.code(204).send()
  })
}
