// Server-data hooks for the notification center (card F1.6): the list query
// behind the bell (badge count included) and the read mutations. The key
// mirrors the protocol resource; both mutations patch the cached list
// optimistically after success (R26: omitting `ids` reads everything) and
// the settle invalidation always refetches the server truth.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Api, ApiError, Event } from '@infinia/v2-client'
import {
  NotificationLevels,
  type Notification,
  type NotificationLevel,
  type NotificationList,
} from '@infinia/v2-protocol'

import { useApi } from '../chat/session/api.js'

export const NOTIFICATIONS_QUERY_KEY = ['notifications'] as const

/**
 * The notification list for the bell: newest first as the server returns
 * it. The whole (first) page loads up front so the badge is live while the
 * popover is closed. `apiOverride` replaces the provider's Api (tests
 * inject a recording stub), the same contract as SessionMenu's `api` prop.
 */
export function useNotificationsQuery(apiOverride?: Api | undefined) {
  const contextApi = useApi()
  const api = apiOverride ?? contextApi
  return useQuery<NotificationList, ApiError>({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: ({ signal }) => api.system.listNotifications({}, { signal }),
  })
}

/**
 * POST /notifications/read. `{ ids }` marks those rows, `{}` marks
 * everything (R26). The caller patches the cache in `onSuccess` and toasts
 * in `onError`; the settle invalidation refetches regardless.
 */
export function useMarkNotificationsRead(apiOverride?: Api | undefined) {
  const contextApi = useApi()
  const api = apiOverride ?? contextApi
  const queryClient = useQueryClient()
  return useMutation<void, ApiError, { ids?: string[] }>({
    mutationFn: ({ ids }) => api.system.markNotificationsRead(ids === undefined ? {} : { ids }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY })
    },
  })
}

/** Rows whose `readAt` is still absent (S-15 Notification field table). */
export function unreadCountOf(items: readonly Notification[]): number {
  return items.filter((item) => item.readAt === undefined).length
}

/**
 * Patches the cached list after a successful read call: `ids` marks those
 * rows, `null` marks every row, each with the given timestamp.
 */
export function patchNotificationsReadCache(
  queryClient: ReturnType<typeof useQueryClient>,
  ids: readonly string[] | null,
  readAt: string,
): void {
  queryClient.setQueryData<NotificationList>(NOTIFICATIONS_QUERY_KEY, (current) => {
    if (current === undefined) return current
    const items = current.items.map((item) => {
      const targeted = ids === null || ids.includes(item.id)
      if (!targeted || item.readAt !== undefined) return item
      return { ...item, readAt }
    })
    return { items, nextCursor: current.nextCursor }
  })
}

/** The wire `level` is a plain string; unknown values degrade to `info`. */
export function levelOf(raw: string): NotificationLevel {
  for (const level of NotificationLevels) {
    if (level === raw) return level
  }
  return 'info'
}

/**
 * Builds the S-15 Notification resource a `notification.created` event
 * carries. The payload itself has no timestamp — the frame envelope's `ts`
 * (UTC ISO-8601) stands in for `createdAt`. The optional producer `kind`
 * (〔2026-12-03 收尾卡〕) rides along when the frame carries it.
 */
export function notificationFromEvent(event: Extract<Event, { type: 'notification.created' }>): Notification {
  const base: Notification = {
    id: event.payload.notificationId,
    level: levelOf(event.payload.level),
    title: event.payload.title,
    createdAt: event.ts,
  }
  if (event.payload.kind !== undefined) base.kind = event.payload.kind
  if (event.payload.body !== undefined) return { ...base, body: event.payload.body }
  return base
}

/**
 * Prepends one live notification to the cached list, replacing any row with
 * the same id so a replayed event never duplicates.
 */
export function prependNotification(list: NotificationList | undefined, notification: Notification): NotificationList {
  const rest = (list?.items ?? []).filter((item) => item.id !== notification.id)
  return { items: [notification, ...rest], nextCursor: list?.nextCursor ?? null }
}
