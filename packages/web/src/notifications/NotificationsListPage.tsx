/*
 * The full notification list (§9.4 新增待办「通知查看全部」): every row the
 * bell panel truncates, filterable by producer kind (全部 / 审批等待 /
 * 运行失败, S-14 R13's two automatic producers via notificationKindOf), with
 * the per-row 标为已读 and the bulk 全部已读. Server data rides the same
 * query key as the bell — one cache, one badge — and a failing read action
 * only toasts. Like the settings pages it degrades without an Api (the
 * queries stay disabled).
 */
import { useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { Api, ApiError } from '@infinia/v2-client'
import type { NotificationList } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../chat/session/api.js'
import { ContentColumn } from '../app/ContentColumn.js'
import { Hint } from '../settings/controls.js'
import { notificationKindOf, type NotificationKind } from './kind.js'
import { NOTIFICATIONS_QUERY_KEY, patchNotificationsReadCache, unreadCountOf } from './queries.js'
import { NotificationRow } from './NotificationBell.js'

type ListFilter = 'all' | Exclude<NotificationKind, 'other'>

const FILTERS: readonly { value: ListFilter; labelKey: string }[] = [
  { value: 'all', labelKey: 'app.notifications.filter.all' },
  { value: 'approval', labelKey: 'app.notifications.filter.approval' },
  { value: 'runFailed', labelKey: 'app.notifications.filter.runFailed' },
]

const PAGE_BUTTON_CLASS =
  'cursor-pointer rounded-full border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 py-1 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'aria-checked:border-[color:var(--accent)] aria-checked:bg-[color:var(--accent-soft)] aria-checked:text-[color:var(--accent)]'

const ACTION_BUTTON_CLASS =
  'cursor-pointer rounded-[6px] border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] ' +
  'transition-colors hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-default disabled:opacity-60 disabled:hover:text-[color:var(--text-3)]'

const STATE_CLASS = 'px-3 py-6 text-center text-[length:var(--fs-13)] text-[color:var(--text-3)]'

export function NotificationsListPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<ListFilter>('all')
  const [readPending, setReadPending] = useState(false)

  const listQuery = useQuery<NotificationList, ApiError>({
    queryKey: NOTIFICATIONS_QUERY_KEY,
    queryFn: ({ signal }) => {
      if (api === null) {
        throw new Error('NotificationsListPage requires an ApiProvider above the component.')
      }
      return api.system.listNotifications({}, { signal })
    },
    enabled: api !== null,
  })

  // POST /notifications/read with the cache patch inlined (bell's contract);
  // one in-flight read at a time, failures only toast.
  const markRead = (body: { ids?: string[] }, onSuccess: () => void): void => {
    if (api === null || readPending) return
    setReadPending(true)
    api.system
      .markNotificationsRead(body.ids === undefined ? {} : { ids: body.ids })
      .then(() => {
        setReadPending(false)
        onSuccess()
        void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_QUERY_KEY })
      })
      .catch(() => {
        setReadPending(false)
        toast.error(t('app.notifications.markFailed'))
      })
  }

  const items = listQuery.data?.items ?? []
  // Prefer the stored `kind` (收尾卡 item 5); rows created before the field
  // existed fall back to the producer-title classification.
  const filtered = filter === 'all' ? items : items.filter((item) => notificationKindOf(item) === filter)
  const unread = unreadCountOf(items)

  const markAll = (): void => {
    markRead({}, () => {
      patchNotificationsReadCache(queryClient, null, new Date().toISOString())
    })
  }

  const markOne = (id: string): void => {
    markRead({ ids: [id] }, () => {
      patchNotificationsReadCache(queryClient, [id], new Date().toISOString())
    })
  }

  return (
    // R129 (E247): the page root is the shared content column — the route's
    // one page-scroll root, with the 768px column and its padding layer.
    <ContentColumn data-part="page-scroll" data-page="notifications">
      <div className="flex items-center justify-between gap-3">
        <h1 data-part="notifications-title" className="text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]">
          {t('app.notifications.page.title')}
        </h1>
        <button
          type="button"
          data-part="notifications-page-mark-all"
          className={ACTION_BUTTON_CLASS + ' text-[length:var(--fs-13)]'}
          disabled={unread === 0 || readPending}
          onClick={markAll}
        >
          {t('app.notifications.markAll')}
        </button>
      </div>

      <div role="group" data-part="notifications-filter" className="mt-4 flex items-center gap-2">
        {FILTERS.map((entry) => (
          <button
            key={entry.value}
            type="button"
            data-part={`filter-${entry.value}`}
            aria-checked={filter === entry.value ? 'true' : 'false'}
            className={PAGE_BUTTON_CLASS}
            onClick={() => {
              setFilter(entry.value)
            }}
          >
            {t(entry.labelKey)}
          </button>
        ))}
      </div>

      <div data-part="notifications-page-body" className="mt-4 overflow-hidden rounded-[var(--r-md)] border border-[color:var(--border)]">
        {listQuery.isPending ? (
          <div data-part="notifications-loading" role="status" className={STATE_CLASS}>
            {t('app.notifications.loading')}
          </div>
        ) : null}
        {listQuery.isError ? (
          <div data-part="notifications-error" role="alert" className={STATE_CLASS + ' text-[color:var(--danger)]'}>
            {t('app.notifications.loadFailed')}
          </div>
        ) : null}
        {!listQuery.isPending && !listQuery.isError && filtered.length === 0 ? (
          <div data-part="notifications-empty" className={STATE_CLASS}>
            {t('app.notifications.empty')}
          </div>
        ) : null}
        {filtered.length > 0 ? (
          <ul data-part="notifications-page-list" className="m-0 list-none p-0">
            {filtered.map((item) => (
              <NotificationRow key={item.id} item={item} now={new Date()} onMarkRead={markOne} />
            ))}
          </ul>
        ) : null}
      </div>

      <Hint>{t('app.notifications.page.hint')}</Hint>
    </ContentColumn>
  )
}
