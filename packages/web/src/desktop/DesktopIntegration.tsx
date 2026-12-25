/*
 * F7.4 desktop system integration, mounted once inside the app provider
 * stack (AppProviders). Invisible effects:
 *
 * - DesktopNotifier: the desktop's ONE global-event tap (a second tap would
 *   split the stream). It drives the prevent-sleep busy report
 *   (`platform:setPowerSaveBlocked`, specs/desktop R29 ⑤), the completion
 *   chime and the turn-completed popup (specs/settings R40), and pops an
 *   approval-waiting / run-failure notification through the `notify` channel
 *   (clicking it focuses the window, R21) gated by the per-type toggles in
 *   the settings `client` group; a `usage` notification additionally pops
 *   when 用量弹窗 is on under the 系统弹窗 master (R40).
 * - TrayBadgeSync: mirrors the notification unread count through the
 *   host-only `setUnreadCount` channel (macOS Dock badge / tray badge, R20).
 * - DesktopSettingsSync / UpdatePopupSync (card 灰色设置, specs/desktop R29):
 *   the app-wide effects of the general/notifications pages — see
 *   desktopSyncs.tsx.
 *
 * All of them degrade to nothing in the browser: the notifier checks the
 * capability, the sync finds no bridge. `connect` is a test seam (fake pump).
 */
import { useEffect, useRef, type ReactNode } from 'react'
import type { Event } from '@infinia/v2-client'

import { DEFAULT_NOTIFICATION_POLICY, type NotificationPolicy } from '@infinia/v2-protocol'

import { useOptionalApi } from '../chat/session/api.js'
import { useGlobalEvents, type GlobalEventsOptions } from '../chat/session/globalEvents.js'
import { notificationKindOf } from '../notifications/kind.js'
import { unreadCountOf, useNotificationsQuery } from '../notifications/queries.js'
import { useClientPreferences, useNotificationPolicy } from '../settings/queries.js'
import { usePlatform } from '../platform/PlatformProvider.js'
import { getDesktopBridge } from '../platform/desktopBridge.js'
import { DesktopSettingsSync, playCompletionChime, turnActivitySyncReducer, UpdatePopupSync } from './desktopSyncs.js'
import { useTranslation } from 'react-i18next'

export interface DesktopNotifierProps {
  /** Overrides the SSE transport (tests inject a fake pump). */
  connect?: GlobalEventsOptions['connect'] | undefined
}

export function DesktopNotifier({ connect }: DesktopNotifierProps): ReactNode {
  const { t } = useTranslation()
  const platform = usePlatform()
  const api = useOptionalApi()
  const prefs = useClientPreferences(api)
  const policy = useNotificationPolicy(api)
  const prefsRef = useRef(prefs.data)
  prefsRef.current = prefs.data
  const policyRef = useRef<NotificationPolicy>(policy.data ?? DEFAULT_NOTIFICATION_POLICY)
  policyRef.current = policy.data ?? DEFAULT_NOTIFICATION_POLICY
  const busyRef = useRef(false)

  useGlobalEvents(
    (event: Event) => {
      // Prevent-sleep: report the turn activity to the host (R29 ⑤).
      const wasBusy = busyRef.current
      busyRef.current = turnActivitySyncReducer(busyRef.current, event)
      if (busyRef.current !== wasBusy) {
        const bridge = getDesktopBridge()
        if (bridge?.setPowerSaveBlocked !== undefined) {
          void bridge.setPowerSaveBlocked(busyRef.current).catch(() => {})
        }
      }
      // Completion chime + turn-completed popup (specs/settings R40).
      if (event.type === 'turn.completed') {
        const settings = policyRef.current
        if (settings.completionSound) playCompletionChime(window.AudioContext)
        if (settings.popupsMaster && settings.popupTurnCompleted && platform.capabilities().systemNotifications) {
          void platform.notify(t('app.desktop.notify.turnCompleted')).catch(() => {})
        }
        return
      }
      if (event.type !== 'notification.created') return
      if (!platform.capabilities().systemNotifications) return
      // Prefer the wire `kind` (收尾卡 item 5); legacy frames without it
      // fall back to the producer-title classification.
      const kind = notificationKindOf(event.payload)
      // Approval/run-failed pop under their own toggles (S-14 R13); the
      // usage reminder pops under 用量弹窗 + the 系统弹窗 master (R40).
      // Everything else stays inside the in-app notification center.
      if (kind === 'other') return
      const toggle = prefsRef.current
      if (kind === 'approval' && toggle?.notifyApproval === false) return
      if (kind === 'runFailed' && toggle?.notifyRunFailed === false) return
      if (kind === 'usage') {
        const settings = policyRef.current
        if (!settings.popupsMaster || !settings.popupUsage) return
      }
      const body = event.payload.body
      void platform.notify(event.payload.title, body).catch(() => {})
    },
    { connect },
  )
  return null
}

export function TrayBadgeSync(): ReactNode {
  const listQuery = useNotificationsQuery()
  const unread = unreadCountOf(listQuery.data?.items ?? [])
  const bridge = getDesktopBridge()

  // The cache is the single unread truth: the bell prepends live events and
  // patches reads into the same query key, and the query subscription here
  // re-renders this effect without a second SSE connection. R27: a stale
  // preload may lack `setUnreadCount` — the badge just degrades to nothing.
  useEffect(() => {
    if (bridge?.setUnreadCount === undefined) return
    void bridge.setUnreadCount(unread).catch(() => {})
  }, [bridge, unread])

  return null
}

export interface DesktopIntegrationProps {
  /** Overrides the SSE transport (tests inject a fake pump). */
  connect?: GlobalEventsOptions['connect'] | undefined
}

export function DesktopIntegration({
  connect,
}: DesktopIntegrationProps): ReactNode {
  return (
    <>
      <DesktopNotifier connect={connect} />
      <TrayBadgeSync />
      <DesktopSettingsSync />
      <UpdatePopupSync />
    </>
  )
}
