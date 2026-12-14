// Public surface of the notification center (card F1.6). The bell is
// shell-free: it resolves the Api and the global event stream itself, so
// the avatar menu mounts <NotificationBell /> wherever it likes. The gate
// is the provider-less-safe mount hosts without the app stack use.
export {
  NotificationBell,
  NotificationBellGate,
  type NotificationBellProps,
} from './NotificationBell.js'
export {
  NOTIFICATIONS_QUERY_KEY,
  levelOf,
  notificationFromEvent,
  patchNotificationsReadCache,
  prependNotification,
  unreadCountOf,
  useMarkNotificationsRead,
  useNotificationsQuery,
} from './queries.js'
export { formatRelativeTime, type RelativeTimeLabels } from './time.js'
