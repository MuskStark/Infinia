// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 启动与托盘 / 网络连接 /
// 运行与性能 cards follow Cherry Studio's GeneralSettings.tsx (same rows,
// order and copy) — 〔2026-12-13 补 · 用户令「灰色设置全部可调」, specs/web R86〕
// every row is now WIRED to the settings document's `ext.desktop` group
// (specs/settings R37; enforcement specs/desktop R29): reads go through
// `useDesktopSettingsGroup` (defaults when the group is absent), each change
// PATCHes the whole merged group, and a failed save only toasts — the local
// choice stands. Rows whose effect needs the desktop shell are disabled in
// the browser with a hint (legitimately conditional, never fake).
/*
 * The static cards of the general settings page (card U6). Upstream defaults
 * (tray on + close-to-tray on, proxy mode 'system', private-network fetch
 * allowed, both runtime switches off) live in the protocol group's defaults.
 * Effective timing: launchOnBoot / trayEnabled / trayOnClose / the proxy's
 * Chromium leg and preventSleep apply live (the DesktopSettingsSync pushes
 * the group to the main process); launchToTray and disableHardwareAcceleration
 * need the next start, and the proxy's backend leg the next backend start —
 * the rows say so in their hints.
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { DesktopSettings } from '@infinia/v2-protocol'
import { DEFAULT_DESKTOP_SETTINGS } from '@infinia/v2-protocol'
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { getDesktopBridge } from '../../platform/desktopBridge.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from '../appearance/primitives.js'
import { SwitchRow } from '../appearance/rows.js'
import { patchExtensionGroup } from '../extGroups.js'
import { useDesktopSettingsGroup } from '../queries.js'

/** Shared card state: the hook's merged group plus the persistence helper. */
function useDesktopCard(): {
  settings: DesktopSettings
  isDesktop: boolean
  patch: (change: Partial<DesktopSettings>) => void
} {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = useOptionalPlatform()
  const query = useDesktopSettingsGroup(api)
  const isDesktop = platform.capabilities().desktop

  const patch = (change: Partial<DesktopSettings>): void => {
    if (api === null) return
    patchExtensionGroup(api, 'ext.desktop', { ...(query.data ?? DEFAULT_DESKTOP_SETTINGS), ...change })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }
  return { settings: query.data ?? DEFAULT_DESKTOP_SETTINGS, isDesktop, patch }
}

export function StartupCard(): ReactNode {
  const { t } = useTranslation()
  const { settings, isDesktop, patch } = useDesktopCard()
  const trayRowsDisabled = !isDesktop || !settings.trayEnabled
  return (
    <SettingGroup testId="general-startup-card">
      <SettingTitle>{t('app.settings.general.sections.startup')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="general-launch-onboot"
        label={t('app.settings.general.launch.onboot')}
        {...(!isDesktop ? { hint: t('app.settings.general.desktopOnly') } : {})}
        checked={settings.launchOnBoot}
        disabled={!isDesktop}
        onCheckedChange={(checked) => patch({ launchOnBoot: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-tray-show"
        label={t('app.settings.general.tray.show')}
        {...(!isDesktop ? { hint: t('app.settings.general.desktopOnly') } : {})}
        checked={settings.trayEnabled}
        disabled={!isDesktop}
        onCheckedChange={(checked) => patch({ trayEnabled: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-launch-totray"
        label={t('app.settings.general.launch.totray')}
        {...(!isDesktop
          ? { hint: t('app.settings.general.desktopOnly') }
          : !settings.trayEnabled
            ? { hint: t('app.settings.general.tray.required') }
            : { hint: t('app.settings.general.launch.totrayHint') })}
        checked={settings.launchToTray}
        disabled={trayRowsDisabled}
        onCheckedChange={(checked) => patch({ launchToTray: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-tray-onclose"
        label={t('app.settings.general.tray.onclose')}
        {...(!isDesktop
          ? { hint: t('app.settings.general.desktopOnly') }
          : !settings.trayEnabled
            ? { hint: t('app.settings.general.tray.required') }
            : {})}
        checked={settings.trayOnClose}
        disabled={trayRowsDisabled}
        onCheckedChange={(checked) => patch({ trayOnClose: checked })}
      />
    </SettingGroup>
  )
}

export function NetworkCard(): ReactNode {
  const { t } = useTranslation()
  const { settings, isDesktop, patch } = useDesktopCard()
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<null | { ok: boolean; detail: string }>(null)
  // The server address drafts locally and commits on blur (one PATCH per
  // edit, the context card's discipline).
  const [serverDraft, setServerDraft] = useState<string | null>(null)
  const proxyModeOptions = [
    { value: 'system', label: t('app.settings.general.proxy.mode.system') },
    { value: 'custom', label: t('app.settings.general.proxy.mode.custom') },
    { value: 'none', label: t('app.settings.general.proxy.mode.none') },
  ] as const

  /** The desktop probe goes through the session proxy (specs/desktop R29 ④). */
  const runProxyTest = (): void => {
    const bridge = getDesktopBridge()
    if (testing || bridge?.proxyTest === undefined) return
    setTesting(true)
    setTestResult(null)
    bridge
      .proxyTest()
      .then((response) => {
        setTesting(false)
        setTestResult({
          ok: response.ok,
          detail: response.ok
            ? t('app.settings.general.proxy.testOk', { status: response.status ?? 0 })
            : t('app.settings.general.proxy.testFailed', { message: response.message ?? '' }),
        })
      })
      .catch(() => {
        setTesting(false)
        setTestResult({ ok: false, detail: t('app.settings.general.proxy.testFailed', { message: '' }) })
      })
  }

  return (
    <SettingGroup testId="general-network-card">
      <SettingTitle>{t('app.settings.general.sections.network')}</SettingTitle>
      <SettingDivider />
      <SettingRow testId="general-proxy-row">
        <SettingRowTitle hint={t('app.settings.general.proxy.hint')}>{t('app.settings.general.proxy.mode')}</SettingRowTitle>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!isDesktop || testing}
            onClick={runProxyTest}
            data-testid="general-proxy-test"
          >
            {t('app.settings.general.proxy.test')}
          </Button>
          <Select
            value={settings.proxyMode}
            onValueChange={(value) => {
              if (value === 'system' || value === 'custom' || value === 'none') patch({ proxyMode: value })
            }}
          >
            <SelectTrigger aria-label={t('app.settings.general.proxy.mode')} size="sm" className="w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {proxyModeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value} className="text-[length:var(--fs-13)]">
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SettingRow>
      {testResult !== null ? (
        <>
          <SettingDivider />
          <div
            data-testid="general-proxy-test-result"
            role="status"
            className={`px-3 text-[length:var(--fs-12)] ${testResult.ok ? 'text-[color:var(--success)]' : 'text-[color:var(--danger)]'}`}
          >
            {testResult.detail}
          </div>
        </>
      ) : null}
      {settings.proxyMode === 'custom' ? (
        <>
          <SettingDivider />
          <SettingRow testId="general-proxy-server-row">
            <SettingRowTitle>{t('app.settings.general.proxy.server')}</SettingRowTitle>
            <div className="w-[220px] max-w-full shrink-0">
              <Input
                aria-label={t('app.settings.general.proxy.server')}
                placeholder="host:port"
                value={serverDraft ?? settings.proxyServer}
                spellCheck={false}
                className="h-8 rounded-lg text-[length:var(--fs-13)]"
                onChange={(event) => setServerDraft(event.target.value)}
                onBlur={() => {
                  if (serverDraft === null) return
                  setServerDraft(null)
                  if (serverDraft !== settings.proxyServer) patch({ proxyServer: serverDraft })
                }}
              />
            </div>
          </SettingRow>
        </>
      ) : null}
      <SettingDivider />
      <SwitchRow
        testId="general-allow-private-network"
        label={t('app.settings.general.fetch.allowPrivateNetwork')}
        hint={t('app.settings.general.fetch.allowPrivateNetworkTip')}
        checked={settings.allowPrivateNetwork}
        onCheckedChange={(checked) => patch({ allowPrivateNetwork: checked })}
      />
    </SettingGroup>
  )
}

export function RuntimeCard(): ReactNode {
  const { t } = useTranslation()
  const { settings, isDesktop, patch } = useDesktopCard()
  return (
    <SettingGroup testId="general-runtime-card">
      <SettingTitle>{t('app.settings.general.sections.runtime')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="general-hardware-acceleration"
        label={t('app.settings.general.hardwareAcceleration')}
        hint={isDesktop ? t('app.settings.general.hardwareAccelerationHint') : t('app.settings.general.desktopOnly')}
        checked={settings.disableHardwareAcceleration}
        disabled={!isDesktop}
        onCheckedChange={(checked) => patch({ disableHardwareAcceleration: checked })}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-prevent-sleep"
        label={t('app.settings.general.power.preventSleep')}
        hint={isDesktop ? t('app.settings.general.power.preventSleepTip') : t('app.settings.general.desktopOnly')}
        checked={settings.preventSleepWhenBusy}
        disabled={!isDesktop}
        onCheckedChange={(checked) => patch({ preventSleepWhenBusy: checked })}
      />
    </SettingGroup>
  )
}
