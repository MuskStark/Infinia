// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: restyled to the Infinia design
// tokens; the data path comes from the settings `system` group, the
// change-directory flow keeps the F4.9 pending-dir contract; the 2026-12-13
// 数据设置接线卡 revision wires every control for real (specs/web R92 修订,
// specs/settings R41) and removes the telemetry card — this product has no
// telemetry at all (removed, not disabled).
/*
 * The wired 数据目录 panel (specs/web R92 修订): Cherry's BasicDataSettings —
 * the 数据 card (backup = the data dir packed into a zip in a picked
 * directory / downloaded in the browser; restore = a picked archive staged
 * for the next boot; lean backup switch) and the 数据目录 card (app data
 * path + open, app logs + open, log retention, clear cache, factory reset).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, useDialog, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../../chat/session/queries.js'
import { usePlatform } from '../../../platform/PlatformProvider.js'
import { useDataSettingsGroup, useSystemSettings } from '../../queries.js'
import { FolderOpenIcon, FolderOutputIcon, SaveIcon } from './icons.js'
import { patchExtensionGroup } from '../../extGroups.js'
import { downloadBytes } from './download.js'
import { SettingCard, SettingCardDivider, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from './primitives.js'
import { confirmRestore } from './restoreConfirm.js'

// R128 ③ (card R9.4): the cards own their padding — no p-4 here — and stack
// 28px apart.
const CARDS_CLASS = 'flex flex-col gap-7'

export function BasicDataPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = usePlatform()
  const system = useSystemSettings(api)
  const dataSettings = useDataSettingsGroup(api)
  const move = useQuery({
    queryKey: ['data', 'directory'],
    queryFn: ({ signal }) => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      return api.data.dataDirectory({ signal })
    },
    enabled: api !== null,
  })

  const dataDir = system.data?.dataDir ?? null
  const logsDir = dataDir === null ? null : `${dataDir}/logs`
  const desktop = platform.capabilities().desktop

  /** Opens a path in the OS file manager (desktop only). */
  const openPath = (path: string | null): void => {
    if (path === null) return
    platform.revealInFolder(path).then((opened) => {
      if (!opened) toast.error(t('app.settings.data.openFailed'))
    })
  }

  /**
   * 修改目录 (specs/settings R42): pick, confirm, record the move. The data
   * is copied at the next boot, before the store opens — never under a
   * running app.
   */
  const recordMove = useMutation({
    mutationFn: async (dir: string): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      await api.data.moveDataDirectory({ directory: dir })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['data', 'directory'] })
      toast.info(t('app.settings.data.pendingSaved'))
    },
    onError: () => {
      toast.error(t('app.settings.data.moveFailed'))
    },
  })

  const changeDataDir = (): void => {
    if (api === null || desktop === false) return
    void platform.pickDirectory().then((dir) => {
      if (dir === null) return
      void dialog
        .confirm({
          title: t('app.settings.data.confirmTitle'),
          message: t('app.settings.data.confirmMessage', { dir }),
          confirmLabel: t('app.settings.data.confirm'),
          cancelLabel: t('app.common.cancel'),
        })
        .then((confirmed) => {
          if (confirmed) recordMove.mutate(dir)
        })
    })
  }

  /** Restarts so a recorded move (or a staged restore) runs. */
  const restart = (): void => {
    if (desktop) void platform.restartBackend()
    else window.location.reload()
  }

  /** 备份 (R92 修订): desktop → picked dir; browser → zip download. */
  const runBackup = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      if (desktop) {
        const directory = await platform.pickDirectory()
        if (directory === null) return
        const result = await api.data.backupData({ directory })
        toast.success(t('app.settings.data.backupDone', { file: result.file }))
        return
      }
      const archive = await api.data.backupData({})
      if (archive.dataBase64 !== undefined) {
        downloadBytes(archive.file, base64ToBytes(archive.dataBase64), 'application/zip')
        toast.success(t('app.settings.data.backupDone', { file: archive.file }))
      }
    },
    onSuccess: () => {},
    onError: () => {
      toast.error(t('app.settings.data.backupFailed'))
    },
  })

  /** 恢复 (R92 修订): stage the picked archive; it lands at the next boot. */
  const runRestore = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      if (desktop) {
        const file = await platform.pickFilePath()
        if (file === null) return
        await api.data.restoreData({ file })
        return
      }
      const [file] = await platform.pickFiles({ multiple: false })
      if (file === undefined) return
      await api.data.restoreData({ name: file.name, dataBase64: await fileToBase64(file) })
    },
    onSuccess: () => {
      toast.info(t('app.settings.data.restoreStaged'))
    },
    onError: () => {
      toast.error(t('app.settings.data.restoreFailed'))
    },
  })

  /** 精简备份 (R41): the whole ext.data group goes back merged. */
  const saveDataSettings = useMutation({
    mutationFn: async (patch: Record<string, unknown>): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      const merged = { ...dataSettings.data, ...patch }
      await patchExtensionGroup(api, 'ext.data', merged as Record<string, unknown>)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  /** 清除缓存 (R92 修订): drop the usage fold cache; it rebuilds on read. */
  const runClearCache = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      await api.data.clearCache()
    },
    onSuccess: () => {
      toast.success(t('app.settings.data.cacheCleared'))
    },
    onError: () => {
      toast.error(t('app.settings.data.cacheClearFailed'))
    },
  })

  /** 重置数据 (R92 修订): confirm, wipe everything, then restart/refresh. */
  const runReset = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('BasicDataPanel requires an ApiProvider above the component.')
      await api.data.resetData()
    },
    onSuccess: () => {
      toast.success(t('app.settings.data.resetDone'))
      if (desktop) void platform.restartBackend()
      else window.location.reload()
    },
    onError: () => {
      toast.error(t('app.settings.data.resetFailed'))
    },
  })

  const reset = (): void => {
    void dialog
      .confirm({
        title: t('app.settings.data.resetConfirmTitle'),
        message: t('app.settings.data.resetConfirmMessage'),
        confirmLabel: t('app.settings.data.reset'),
        cancelLabel: t('app.common.cancel'),
      })
      .then((confirmed) => {
        if (confirmed) runReset.mutate()
      })
  }

  const clearCache = (): void => {
    void dialog
      .confirm({
        title: t('app.settings.data.cacheConfirmTitle'),
        message: t('app.settings.data.cacheConfirmMessage'),
        confirmLabel: t('app.settings.data.clearCache'),
        cancelLabel: t('app.common.cancel'),
      })
      .then((confirmed) => {
        if (confirmed) runClearCache.mutate()
      })
  }

  const busy = runBackup.isPending || runRestore.isPending || runReset.isPending

  return (
    <div className={CARDS_CLASS}>
      <SettingCard testId="data-backup-card">
        <SettingCardTitle>{t('app.settings.data.title')}</SettingCardTitle>
        <SettingCardDivider />
        <SettingCardRow testId="data-backup-row">
          <SettingCardRowTitle>{t('app.settings.data.backupRestore')}</SettingCardRowTitle>
          <div className="flex gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              data-testid="data-backup-button"
              onClick={() => runBackup.mutate()}
            >
              <SaveIcon />
              {t('app.settings.data.backup')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              data-testid="data-restore-button"
              onClick={() => void confirmRestore(dialog, t).then((confirmed) => { if (confirmed) runRestore.mutate() })}
            >
              <FolderOpenIcon />
              {t('app.settings.data.restore')}
            </Button>
          </div>
        </SettingCardRow>
        <SettingCardDivider />
        <SettingCardRow testId="data-skip-backup-row">
          <SettingCardRowTitle hint={t('app.settings.data.skipBackupHint')}>{t('app.settings.data.skipBackup')}</SettingCardRowTitle>
          <Switch
            checked={dataSettings.data?.leanBackup ?? false}
            disabled={saveDataSettings.isPending}
            onCheckedChange={(leanBackup) => saveDataSettings.mutate({ leanBackup })}
            aria-label={t('app.settings.data.skipBackup')}
          />
        </SettingCardRow>
      </SettingCard>

      <SettingCard testId="data-directory-card">
        <SettingCardTitle>{t('app.settings.data.dataTitle')}</SettingCardTitle>
        <SettingCardDivider />
        <SettingCardRow testId="data-app-data-row">
          <SettingCardRowTitle>{t('app.settings.data.appData')}</SettingCardRowTitle>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <span
              data-part="data-dir"
              title={dataDir ?? undefined}
              className="ml-1.5 inline-block min-w-0 flex-1 cursor-pointer truncate text-right text-[length:var(--fs-13)] text-[color:var(--text-3)]"
              onClick={() => desktop && openPath(dataDir)}
            >
              {dataDir ?? '…'}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 shrink-0 text-[color:var(--text-2)]"
              aria-label={t('app.settings.data.modifyDir')}
              title={t('app.settings.data.modifyDir')}
              data-testid="data-dir-change"
              onClick={changeDataDir}
            >
              <FolderOutputIcon />
            </Button>
            {desktop ? (
              <Button
                variant="outline"
                size="sm"
                data-testid="data-dir-open"
                onClick={() => openPath(dataDir)}
              >
                {t('app.settings.data.open')}
              </Button>
            ) : null}
          </div>
        </SettingCardRow>
        {move.data?.pending !== undefined && move.data.pending !== null ? (
          <p data-part="data-dir-pending" className="mt-2 flex items-center justify-end gap-2 text-[length:var(--fs-13)] text-[color:var(--info)]">
            <span>{t('app.settings.data.pending', { dir: move.data.pending })}</span>
            <Button variant="outline" size="sm" data-testid="data-dir-restart" onClick={restart}>
              {t('app.settings.data.restart')}
            </Button>
          </p>
        ) : null}
        {move.data?.error != null ? (
          <p data-part="data-dir-error" className="mt-2 text-right text-[length:var(--fs-13)] text-[color:var(--danger)]">
            {t('app.settings.data.moveError', { message: move.data.error })}
          </p>
        ) : null}
        <SettingCardDivider />
        <SettingCardRow testId="data-app-logs-row">
          <SettingCardRowTitle>{t('app.settings.data.appLogs')}</SettingCardRowTitle>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
            <span
              data-part="data-logs-dir"
              title={logsDir ?? undefined}
              className="ml-1.5 inline-block min-w-0 flex-1 cursor-pointer truncate text-right text-[length:var(--fs-13)] text-[color:var(--text-3)]"
              onClick={() => desktop && openPath(logsDir)}
            >
              {logsDir ?? '…'}
            </span>
            {desktop ? (
              <Button variant="outline" size="sm" data-testid="data-logs-open" onClick={() => openPath(logsDir)}>
                {t('app.settings.data.openLogs')}
              </Button>
            ) : null}
          </div>
        </SettingCardRow>
        <SettingCardDivider />
        <SettingCardRow testId="data-log-retention-row">
          <SettingCardRowTitle hint={t('app.settings.data.logRetentionHint')}>{t('app.settings.data.logRetention')}</SettingCardRowTitle>
          <Select
            value={String(dataSettings.data?.logRetentionDays ?? 30)}
            onValueChange={(value) => saveDataSettings.mutate({ logRetentionDays: Number(value) })}
          >
            <SelectTrigger aria-label={t('app.settings.data.logRetention')} className="w-[120px]" data-testid="data-log-retention-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[7, 30, 90].map((days) => (
                <SelectItem key={days} value={String(days)}>
                  {t('app.settings.data.logRetentionDays', { days })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingCardRow>
        <SettingCardDivider />
        <SettingCardRow testId="data-clear-cache-row">
          <SettingCardRowTitle>{t('app.settings.data.clearCache')}</SettingCardRowTitle>
          <Button
            variant="outline"
            size="sm"
            disabled={runClearCache.isPending}
            data-testid="data-clear-cache-button"
            onClick={clearCache}
          >
            {t('app.settings.data.clearCache')}
          </Button>
        </SettingCardRow>
        <SettingCardDivider />
        <SettingCardRow testId="data-reset-row">
          <SettingCardRowTitle>{t('app.settings.data.resetData')}</SettingCardRowTitle>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            data-testid="data-reset-button"
            onClick={reset}
          >
            {t('app.settings.data.reset')}
          </Button>
        </SettingCardRow>
      </SettingCard>
    </div>
  )
}

/** Decodes the browser backup branch's base64 archive into bytes. */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Reads a picked File into the base64 the restore route accepts. */
async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const CHUNK = 0x8000
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK))
  }
  return btoa(binary)
}
