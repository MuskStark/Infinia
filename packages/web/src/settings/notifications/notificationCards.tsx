// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 通知中心 / 用量 / 系统弹窗
// cards follow Cherry Studio's NotificationSettings.tsx (same rows, order and
// copy) — 〔2026-12-13 补 · 用户令「灰色设置全部可调」, specs/web R87〕every
// remaining row is WIRED to the settings document's `ext.notifications`
// group (specs/settings R40). Four rows that gate features Infinia does not
// have are retired from the card: 官方 (no official-announcements producer),
// 备份, 知识库, 小程序通知 (no backup / knowledge-base / mini-app producers) —
// specs/web R87 〔2026-12-13 补〕. The 系统弹窗 master gates every popup path
// (turn completed / usage / update); the Infinia card's two legacy popup
// toggles stay independent of it. The usage card's budget + threshold drive
// the composition root's daily usage monitor (one reminder per day).
/*
 * The three cards of the notifications settings page (card U6). Defaults
 * (centre categories on, sound off, no budget, threshold 80, popups off) are
 * the protocol group's defaults; a document without the group renders them.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { NotificationPolicy } from '@infinia/v2-protocol'
import { DEFAULT_NOTIFICATION_POLICY } from '@infinia/v2-protocol'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { SettingDivider, SettingGroup, SettingTitle } from '../appearance/primitives.js'
import { SwitchRow } from '../appearance/rows.js'
import { patchExtensionGroup } from '../extGroups.js'
import { useNotificationPolicy } from '../queries.js'
import { NumberFieldRow } from '../general/rows.js'

export const NOTIFICATION_DEFAULTS = DEFAULT_NOTIFICATION_POLICY

/** Whole-group persistence over the loaded group; failure keeps the choice. */
function usePolicyPatch(): (policy: NotificationPolicy | undefined, change: Partial<NotificationPolicy>) => void {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  return (policy, change) => {
    if (api === null) return
    patchExtensionGroup(api, 'ext.notifications', { ...(policy ?? DEFAULT_NOTIFICATION_POLICY), ...change })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.notifications.saveFailed'))
      })
  }
}

export function NotificationCenterCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const policy = useNotificationPolicy(api)
  const settings = policy.data ?? DEFAULT_NOTIFICATION_POLICY
  const patch = usePolicyPatch()
  const persist = (change: Partial<NotificationPolicy>): void => {
    patch(policy.data, change)
  }
  return (
    <SettingGroup testId="notifications-center-card">
      <SettingTitle>{t('app.settings.notifications.center')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="notifications-center-system"
        label={t('app.settings.notifications.center.system')}
        hint={t('app.settings.notifications.center.systemTip')}
        checked={settings.centerSystem}
        disabled={api === null}
        onCheckedChange={(checked) => persist({ centerSystem: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-center-usage"
        label={t('app.settings.notifications.center.usage')}
        hint={t('app.settings.notifications.center.usageTip')}
        checked={settings.centerUsage}
        disabled={api === null}
        onCheckedChange={(checked) => persist({ centerUsage: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-completion-sound"
        label={t('app.settings.notifications.completionSound')}
        checked={settings.completionSound}
        disabled={api === null}
        onCheckedChange={(checked) => persist({ completionSound: checked })}
      />
    </SettingGroup>
  )
}

export function NotificationUsageCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const policy = useNotificationPolicy(api)
  const settings = policy.data ?? DEFAULT_NOTIFICATION_POLICY
  const patch = usePolicyPatch()
  const persist = (change: Partial<NotificationPolicy>): void => {
    patch(policy.data, change)
  }
  const commitBudget = (value: number | null): void => {
    // The field renders k; empty = no budget (null).
    persist({ dailyBudgetTokens: value === null ? null : Math.max(1, Math.round(value * 1000)) })
  }
  const commitThreshold = (value: number | null): void => {
    if (value === null) return
    persist({ dailyThreshold: Math.min(100, Math.max(1, Math.round(value))) })
  }
  return (
    <SettingGroup testId="notifications-usage-card">
      <SettingTitle>{t('app.settings.notifications.usage')}</SettingTitle>
      <SettingDivider />
      <NumberFieldRow
        testId="notifications-daily-budget"
        label={t('app.settings.notifications.dailyBudget')}
        hint={t('app.settings.notifications.dailyBudgetHint')}
        value={settings.dailyBudgetTokens === null ? null : settings.dailyBudgetTokens / 1000}
        min={0.1}
        step={0.1}
        suffix="k"
        narrow
        onBlur={commitBudget}
      />
      <SettingDivider />
      <NumberFieldRow
        testId="notifications-daily-threshold"
        label={t('app.settings.notifications.dailyThreshold')}
        value={settings.dailyThreshold}
        min={1}
        max={100}
        step={1}
        narrow
        onBlur={commitThreshold}
      />
    </SettingGroup>
  )
}

export function NotificationPopupsCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const policy = useNotificationPolicy(api)
  const settings = policy.data ?? DEFAULT_NOTIFICATION_POLICY
  const patch = usePolicyPatch()
  const persist = (change: Partial<NotificationPolicy>): void => {
    patch(policy.data, change)
  }
  const childDisabled = api === null || !settings.popupsMaster
  const childHint = settings.popupsMaster ? undefined : t('app.settings.notifications.popups.masterRequired')
  return (
    <SettingGroup testId="notifications-popups-card">
      <SettingTitle>{t('app.settings.notifications.popups')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="notifications-popups-master"
        label={t('app.settings.notifications.systemPopups')}
        hint={t('app.settings.notifications.popups.masterTip')}
        checked={settings.popupsMaster}
        disabled={api === null}
        onCheckedChange={(checked) => persist({ popupsMaster: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-popup-turn-completed"
        label={t('app.settings.notifications.assistant')}
        hint={t('app.settings.notifications.tip')}
        checked={settings.popupTurnCompleted}
        disabled={childDisabled}
        onCheckedChange={(checked) => persist({ popupTurnCompleted: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-popup-usage"
        label={t('app.settings.notifications.usagePopups')}
        checked={settings.popupUsage}
        disabled={childDisabled}
        onCheckedChange={(checked) => persist({ popupUsage: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="notifications-popup-update"
        label={t('app.settings.notifications.update')}
        checked={settings.popupUpdate}
        disabled={childDisabled}
        onCheckedChange={(checked) => persist({ popupUpdate: checked })}
      />
    </SettingGroup>
  )
}
