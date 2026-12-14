/*
 * The page-tail Infinia card of the notifications settings page (card U11,
 * specs/web/SPEC.md R87 amendment): the two old F4.8 notification toggles
 * Cherry's NotificationSettings page has no row for come back as one extra
 * card appended after the three upstream cards, in the same card style as
 * the rest of the page. Wired exactly as the old F4.8 page wired them: same
 * client keys (`notifications.approvalWaiting` / `notifications.runFailed`),
 * same PATCH discipline (wholesale `client` merge via patchClientKeys,
 * S-14 R4), same defaults-on semantics — the switches gate only the system
 * popups (DesktopIntegration); turned-off types are still recorded in the
 * notification centre. A failed save only toasts, the local choice stands.
 * Copy is the old page's i18n keys restored verbatim.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { CLIENT_KEYS, patchClientKeys } from '../clientSettings.js'
import { useClientPreferences } from '../queries.js'
import { SettingDivider, SettingGroup, SettingTitle } from '../appearance/primitives.js'
import { SwitchRow } from '../appearance/rows.js'

export function NotificationsInfiniaCard(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const prefs = useClientPreferences(api)

  /** Persist one toggle; a failure keeps the local choice + toasts. */
  const persist = (key: string, value: boolean): void => {
    if (api === null) return
    patchClientKeys(api, { [key]: value })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.notifications.saveFailed'))
      })
  }

  return (
    <SettingGroup testId="notifications-infinia-card">
      <SettingTitle>{t('app.settings.infinia.cardTitle')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="notifications-approval-row"
        label={t('app.settings.notifications.approval')}
        hint={t('app.settings.notifications.approvalHint')}
        checked={prefs.data?.notifyApproval ?? true}
        onCheckedChange={(checked) => {
          persist(CLIENT_KEYS.notifyApproval, checked)
        }}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-run-failed-row"
        label={t('app.settings.notifications.runFailed')}
        hint={t('app.settings.notifications.runFailedHint')}
        checked={prefs.data?.notifyRunFailed ?? true}
        onCheckedChange={(checked) => {
          persist(CLIENT_KEYS.notifyRunFailed, checked)
        }}
      />
    </SettingGroup>
  )
}
