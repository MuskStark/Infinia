/*
 * The page-tail Infinia card of the general settings page (card U11,
 * specs/web/SPEC.md R86 amendment): the two old F4.8 settings Cherry's
 * GeneralSettings page has no row for come back as one extra card appended
 * after the eight upstream cards, in the same card style as the rest of the
 * page (white bordered rounded card, 15px semibold title, 32px rows,
 * hairline separators — the U2/U6 primitives). Wired exactly as the old
 * F4.8 page wired them: same client keys (`general.launchBehavior` /
 * `general.defaultWorkspaceDir`), same PATCH discipline (wholesale `client`
 * merge via patchClientKeys, S-14 R4), same desktop capability gate on the
 * 更改 button; a failed save only toasts, the local choice stands. Copy is
 * the old page's i18n keys restored verbatim. `general.sendKey` is NOT here
 * — its home is the appearance page's 发送快捷键 row (R85 amendment).
 * Card W5 adds the `client.webhookBaseUrl` row (specs/http 路由表补记): the
 * public prefix webhook trigger addresses are built from; saved on blur.
 */
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { ACTION_BUTTON_CLASS, Segmented } from '../controls.js'
import { CLIENT_KEYS, patchClientKeys, type LaunchBehavior } from '../clientSettings.js'
import { useClientPreferences } from '../queries.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from '../appearance/primitives.js'

/** The old F4.8 launch choices, restored verbatim. */
const LAUNCH_OPTIONS = [
  { value: 'reopen', labelKey: 'app.settings.general.launch.reopen' },
  { value: 'home', labelKey: 'app.settings.general.launch.home' },
] as const

const INPUT_CLASS =
  'h-[32px] w-full max-w-72 min-w-0 rounded-lg border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3 ' +
  'font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text)] ' +
  'placeholder:text-[color:var(--text-3)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export function GeneralInfiniaCard(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = useOptionalPlatform()
  const prefs = useClientPreferences(api)
  const [pickingDir, setPickingDir] = useState(false)

  const desktop = platform.capabilities().desktop

  /** Persist one client-group key; a failure keeps the local choice + toasts. */
  const persist = (keys: Record<string, unknown>): void => {
    if (api === null) return
    patchClientKeys(api, keys)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }

  const pickLaunchBehavior = (value: string): void => {
    const behavior: LaunchBehavior = value === 'home' ? 'home' : 'reopen'
    persist({ [CLIENT_KEYS.launchBehavior]: behavior })
  }

  /** Desktop: pick a directory, confirm, remember it as the default. */
  const changeWorkspaceDir = (): void => {
    if (pickingDir || api === null) return
    setPickingDir(true)
    platform
      .pickDirectory()
      .then((dir) => {
        setPickingDir(false)
        if (dir === null) return
        return patchClientKeys(api, { [CLIENT_KEYS.defaultWorkspaceDir]: dir })
          .then(() => {
            void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
            toast.success(t('app.settings.general.workspace.saved'))
          })
          .catch(() => {
            toast.error(t('app.settings.general.saveFailed'))
          })
      })
      .catch(() => {
        setPickingDir(false)
      })
  }

  const workspaceDir = prefs.data?.defaultWorkspaceDir ?? null
  const launch = prefs.data?.launchBehavior ?? null

  // — card W5 · client.webhookBaseUrl (specs/http 路由表补记) —
  const savedWebhookBaseUrl = prefs.data?.webhookBaseUrl ?? null
  const [webhookBaseUrl, setWebhookBaseUrl] = useState(savedWebhookBaseUrl ?? '')
  // The settings fetch landing replaces the draft (the row may render before
  // the query resolves — the same discipline as the web-search page).
  useEffect(() => {
    setWebhookBaseUrl(savedWebhookBaseUrl ?? '')
  }, [savedWebhookBaseUrl])

  /** Saves on blur; empty clears (empty = the request Origin is the base). */
  const saveWebhookBaseUrl = (): void => {
    if (api === null) return
    const trimmed = webhookBaseUrl.trim()
    if (trimmed === (savedWebhookBaseUrl ?? '')) return
    patchClientKeys(api, { [CLIENT_KEYS.webhookBaseUrl]: trimmed })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
        toast.success(t('app.settings.general.webhookBaseUrlSaved'))
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }

  return (
    <SettingGroup testId="general-infinia-card">
      <SettingTitle>{t('app.settings.infinia.cardTitle')}</SettingTitle>
      <SettingDivider />
      <SettingRow testId="general-launch-row">
        <SettingRowTitle hint={t('app.settings.general.launchHint')}>
          {t('app.settings.general.launch')}
        </SettingRowTitle>
        <Segmented
          testId="general-launch-segmented"
          value={launch ?? 'reopen'}
          options={LAUNCH_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
          onSelect={pickLaunchBehavior}
        />
      </SettingRow>
      <SettingDivider />
      <SettingRow testId="general-workspace-row">
        <SettingRowTitle hint={desktop ? t('app.settings.general.workspaceHint') : t('app.settings.general.workspace.desktopOnly')}>
          {t('app.settings.general.workspace')}
        </SettingRowTitle>
        <div className="flex min-w-0 items-center gap-2">
          <code
            data-part="general-workspace-dir"
            className="min-w-0 max-w-64 truncate rounded-lg border border-[color:var(--border)] bg-[color:var(--bg-subtle)] px-3 py-1.5 font-[family-name:var(--mono)] text-[length:var(--fs-13)] text-[color:var(--text-2)]"
          >
            {workspaceDir ?? t('app.settings.general.workspace.unset')}
          </code>
          {desktop ? (
            <button
              type="button"
              data-part="general-workspace-change"
              disabled={pickingDir}
              onClick={changeWorkspaceDir}
              className={ACTION_BUTTON_CLASS}
            >
              {t('app.settings.general.workspace.change')}
            </button>
          ) : null}
        </div>
      </SettingRow>
      <SettingDivider />
      <SettingRow testId="general-webhook-base-url-row">
        <SettingRowTitle hint={t('app.settings.general.webhookBaseUrlHint')}>
          {t('app.settings.general.webhookBaseUrl')}
        </SettingRowTitle>
        <input
          aria-label={t('app.settings.general.webhookBaseUrl')}
          data-part="general-webhook-base-url"
          value={webhookBaseUrl}
          onChange={(event) => setWebhookBaseUrl(event.target.value)}
          onBlur={saveWebhookBaseUrl}
          placeholder={t('app.settings.general.webhookBaseUrlPlaceholder')}
          className={INPUT_CLASS}
        />
      </SettingRow>
    </SettingGroup>
  )
}
