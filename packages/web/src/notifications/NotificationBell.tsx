/*
 * Notification center entry (card F1.6): the bell button with the unread
 * count badge and the popover list. The badge hides at zero; the panel
 * holds the 全部已读 action, the live list (unread rows highlighted) with
 * a per-row 标为已读, and the loading/empty states. Rows arrive from the
 * notifications query; `notification.created` events ride the global event
 * tap (chat/session/globalEvents.ts) and are pushed onto the top of the
 * cached list. Read calls go through POST /notifications/read and patch
 * the cache on success; failures surface as error toasts.
 */
import { Component, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import type { Api } from '@infinia/v2-client'
import type { Notification, NotificationList } from '@infinia/v2-protocol'
import { Popover, PopoverContent, PopoverTrigger, useToast } from '@infinia/v2-ui'

import { useGlobalEvents, type GlobalEventsOptions } from '../chat/session/globalEvents.js'
import {
  NOTIFICATIONS_QUERY_KEY,
  notificationFromEvent,
  patchNotificationsReadCache,
  prependNotification,
  unreadCountOf,
  useMarkNotificationsRead,
  useNotificationsQuery,
} from './queries.js'
import { formatRelativeTime } from './time.js'

export interface NotificationBellProps {
  /** Overrides the Api from the provider; tests inject a recording stub. */
  api?: Api
  /** Overrides the SSE transport (tests inject a fake pump). */
  connect?: GlobalEventsOptions['connect']
  /**
   * Collapsed-rail variant: the bell shows up only while it has unread
   * items (the badge is the whole point), and disappears again at zero.
   */
  hideAtZero?: boolean
}

// Same geometry as the header's icon buttons (chat/layout/ChatHeader.tsx);
// copied, not imported, so the bell stays independent of the shell files.
const ICON_BUTTON_CLASS =
  'relative flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-[var(--r-sm)] border-0 bg-transparent ' +
  'p-0 text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none [&_svg]:h-[18px] [&_svg]:w-[18px]'

const MARK_ALL_CLASS =
  'cursor-pointer rounded-[6px] border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] ' +
  'transition-colors hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-default disabled:text-[color:var(--text-3)] disabled:opacity-60 disabled:hover:text-[color:var(--text-3)]'

const MARK_ONE_CLASS =
  'cursor-pointer rounded-[4px] border-0 bg-transparent p-0 text-[length:var(--fs-12)] text-[color:var(--text-3)] ' +
  'underline-offset-2 transition-colors hover:text-[color:var(--text)] hover:underline ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function BellIcon(): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  )
}

/** One notification row; shared with the /notifications list page (§9.4). */
export function NotificationRow({ item, now, onMarkRead }: {
  readonly item: Notification
  readonly now: Date
  readonly onMarkRead: (id: string) => void
}): ReactNode {
  const { t } = useTranslation()
  const unread = item.readAt === undefined
  const labels = {
    justNow: t('app.notifications.time.justNow'),
    minutesAgo: (n: number) => t('app.notifications.time.minutesAgo', { n }),
    yesterday: t('app.notifications.time.yesterday'),
  }
  return (
    <li
      data-part="notification-item"
      data-unread={unread ? 'true' : 'false'}
      className={`flex items-start gap-2 px-3 py-2${unread ? ' bg-[color:var(--accent-soft)]' : ''}`}
    >
      <span
        aria-hidden="true"
        className={`mt-[7px] h-1.5 w-1.5 flex-none rounded-full ${unread ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--border-strong)]'}`}
      />
      <div className="min-w-0 flex-1">
        <div
          data-part="notification-item-title"
          className={`truncate text-[length:var(--fs-13)] ${unread ? 'font-semibold text-[color:var(--text)]' : 'text-[color:var(--text-2)]'}`}
        >
          {item.title}
        </div>
        {item.body !== undefined ? (
          <div
            data-part="notification-item-body"
            className="mt-0.5 line-clamp-2 text-[length:var(--fs-12)] leading-relaxed text-[color:var(--text-2)]"
          >
            {item.body}
          </div>
        ) : null}
        <div className="mt-0.5 flex items-center gap-2">
          <time
            data-part="notification-item-time"
            dateTime={item.createdAt}
            className="text-[length:var(--fs-12)] text-[color:var(--text-3)]"
          >
            {formatRelativeTime(item.createdAt, now, labels)}
          </time>
          {unread ? (
            <button
              type="button"
              data-part="notification-mark-read"
              className={MARK_ONE_CLASS}
              onClick={() => {
                onMarkRead(item.id)
              }}
            >
              {t('app.notifications.markRead')}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  )
}

/** The bell + popover pair the avatar menu mounts (F1.6). */
export function NotificationBell({
 api, connect, hideAtZero = false }: NotificationBellProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)

  const listQuery = useNotificationsQuery(api)
  const markRead = useMarkNotificationsRead(api)

  // F1.6: a live `notification.created` lands on top of the cached list and
  // raises the badge (the row has no readAt yet, so unreadCountOf climbs).
  useGlobalEvents(
    (event) => {
      if (event.type !== 'notification.created') return
      const notification = notificationFromEvent(event)
      queryClient.setQueryData<NotificationList>(NOTIFICATIONS_QUERY_KEY, (current) =>
        prependNotification(current, notification),
      )
    },
    { connect },
  )

  const items = listQuery.data?.items ?? []
  const unread = unreadCountOf(items)
  // After the hooks: the collapsed-rail variant contributes nothing at zero.
  if (hideAtZero && unread === 0) return null

  const markOne = (id: string): void => {
    markRead.mutate(
      { ids: [id] },
      {
        onSuccess: () => {
          patchNotificationsReadCache(queryClient, [id], new Date().toISOString())
        },
        onError: () => {
          toast.error(t('app.notifications.markFailed'))
        },
      },
    )
  }

  const markAll = (): void => {
    markRead.mutate(
      {},
      {
        onSuccess: () => {
          patchNotificationsReadCache(queryClient, null, new Date().toISOString())
        },
        onError: () => {
          toast.error(t('app.notifications.markFailed'))
        },
      },
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('app.notifications.bell.aria')}
          data-slot="notification-bell"
          className={ICON_BUTTON_CLASS}
        >
          <BellIcon />
          {unread > 0 ? (
            <span
              data-part="notification-badge"
              aria-label={t('app.notifications.unread.aria', { n: unread })}
              className="absolute -right-1 -top-1 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[color:var(--danger)] px-1 text-[length:10px] font-semibold leading-none text-[color:var(--bg)]"
            >
              {unread}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-80 overflow-hidden p-0">
        <div data-part="notification-panel">
          <div
            data-part="notification-head"
            className="flex items-center justify-between border-b border-[color:var(--border)] px-3 py-2"
          >
            <span
              data-part="notification-title"
              className="text-[length:var(--fs-13)] font-semibold text-[color:var(--text)]"
            >
              {t('app.notifications.title')}
            </span>
            <button
              type="button"
              data-part="notifications-mark-all"
              className={MARK_ALL_CLASS}
              disabled={unread === 0 || markRead.isPending}
              onClick={markAll}
            >
              {t('app.notifications.markAll')}
            </button>
          </div>
          <div data-part="notification-body" className="max-h-[360px] overflow-y-auto">
            {listQuery.isPending ? (
              <div
                data-part="notifications-loading"
                role="status"
                className="px-3 py-6 text-center text-[length:var(--fs-13)] text-[color:var(--text-3)]"
              >
                {t('app.notifications.loading')}
              </div>
            ) : null}
            {listQuery.isError ? (
              <div
                data-part="notifications-error"
                role="alert"
                className="px-3 py-6 text-center text-[length:var(--fs-13)] text-[color:var(--danger)]"
              >
                {t('app.notifications.loadFailed')}
              </div>
            ) : null}
            {!listQuery.isPending && !listQuery.isError && items.length === 0 ? (
              <div
                data-part="notifications-empty"
                className="px-3 py-6 text-center text-[length:var(--fs-13)] text-[color:var(--text-3)]"
              >
                {t('app.notifications.empty')}
              </div>
            ) : null}
            {items.length > 0 ? (
              <ul data-part="notification-list" className="m-0 list-none p-0">
                {items.map((item) => (
                  <NotificationRow key={item.id} item={item} now={new Date()} onMarkRead={markOne} />
                ))}
              </ul>
            ) : null}
          </div>
          {/* §9.4 新增待办: the full list page behind the panel footer. */}
          <div
            data-part="notification-foot"
            className="border-t border-[color:var(--border)] px-3 py-2 text-center"
          >
            <Link
              to="/notifications"
              data-part="notifications-view-all"
              className={MARK_ALL_CLASS}
              onClick={() => {
                setOpen(false)
              }}
            >
              {t('app.notifications.viewAll')}
            </Link>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface GateState {
  failed: boolean
}

/**
 * Swallows the provider seams' render errors: outside the app stack (bare
 * router shells, previews without ApiProvider/QueryClient/ToastHost) the
 * bell's hooks throw, the boundary catches, and the bell silently stays out
 * of the tree instead of taking the rail down with it.
 */
class BellGateBoundary extends Component<{ children: ReactNode }, GateState> {
  override state: GateState = { failed: false }

  static getDerivedStateFromError(): GateState {
    return { failed: true }
  }

  override componentDidCatch(): void {}

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * The mount the NavRail uses: the bell when the provider stack exists, and
 * nothing at all when it doesn't. `hideAtZero` is passed through for the
 * collapsed rail's badge-only slot.
 */
export function NotificationBellGate(props: NotificationBellProps): ReactNode {
  return (
    <BellGateBoundary>
      <NotificationBell {...props} />
    </BellGateBoundary>
  )
}
