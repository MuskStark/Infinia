// Notification producer kinds (S-14 R13 + 〔2026-12-03 收尾卡〕 + 〔2026-12-13 补 ·
// specs/settings R40〕): the settings toggles and the desktop system
// notifications classify notifications by the automatic producer that raised
// them — approval waiting, run failed, and the daily usage reminder. The wire
// carries an optional `kind` (approval | runFailed | info | usage, S-15
// Notification 字段表); consumers prefer it and fall back to the producer's
// fixed English titles (packages/agent notification producers: 'Approval
// required', 'Run failed') for rows and frames that predate the field.
// Anything else — including an explicit `info` kind — is 'other': in-app
// only, never a system notification.
export type NotificationKind = 'approval' | 'runFailed' | 'usage' | 'other'

/** The producer titles this project's automatic notifications carry. */
export const APPROVAL_NOTIFICATION_TITLE = 'Approval required'
export const RUN_FAILED_NOTIFICATION_TITLE = 'Run failed'
/** specs/settings R40: the daily usage reminder's fixed English title. */
export const USAGE_NOTIFICATION_TITLE = 'Daily usage threshold reached'

/** The classification input: a Notification resource or a `notification.created` payload. */
export interface NotificationKindSource {
  kind?: 'approval' | 'runFailed' | 'info' | 'usage' | undefined
  title: string
}

function notificationKindOfTitle(title: string): NotificationKind {
  if (title === APPROVAL_NOTIFICATION_TITLE) return 'approval'
  if (title === RUN_FAILED_NOTIFICATION_TITLE) return 'runFailed'
  if (title === USAGE_NOTIFICATION_TITLE) return 'usage'
  return 'other'
}

export function notificationKindOf(item: NotificationKindSource): NotificationKind {
  if (item.kind === 'approval' || item.kind === 'runFailed' || item.kind === 'usage') return item.kind
  if (item.kind === 'info') return 'other'
  return notificationKindOfTitle(item.title)
}
