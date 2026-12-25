/*
 * 本地备份 panel (specs/web R92 修订 · 数据设置接线卡): the backup directory
 * preference + one-click backup into it + restore from the most recent local
 * backup. The directory and the last written archive ride the `client` group
 * (`dataUsage.backupDir` / `dataUsage.lastBackupFile`, S-14 R4); the backup
 * itself is `POST /api/v1/data/backup` with the server packing the zip.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, useDialog, useToast } from '@infinia/v2-ui'

import { confirmRestore } from '../restoreConfirm.js'

import { useOptionalApi } from '../../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../../../chat/session/queries.js'
import { usePlatform } from '../../../../platform/PlatformProvider.js'
import { CLIENT_KEYS, patchClientKeys } from '../../../clientSettings.js'
import { useClientPreferences } from '../../../queries.js'
import { SettingCard, SettingCardDivider, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from '../primitives.js'
import { FolderOpenIcon } from '../icons.js'

export function LocalBackupPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = usePlatform()
  const prefs = useClientPreferences(api)
  const desktop = platform.capabilities().desktop

  const backupDir = prefs.data?.backupDir ?? null
  const lastBackupFile = prefs.data?.lastBackupFile ?? null

  const savePrefs = useMutation({
    mutationFn: async (keys: Record<string, unknown>): Promise<void> => {
      if (api === null) throw new Error('LocalBackupPanel requires an ApiProvider above the component.')
      await patchClientKeys(api, keys)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  /** One-click backup into the stored directory (pick first when unset). */
  const backupNow = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('LocalBackupPanel requires an ApiProvider above the component.')
      let directory = backupDir
      if (desktop && directory === null) {
        directory = await platform.pickDirectory()
        if (directory === null) throw new Error('cancelled')
      }
      if (directory === null) throw new Error('cancelled')
      const result = await api.data.backupData({ directory })
      await patchClientKeys(api, { [CLIENT_KEYS.lastBackupFile]: `${directory}/${result.file}` })
      toast.success(t('app.settings.data.backupDone', { file: result.file }))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    },
    onError: (error) => {
      if ((error as Error).message !== 'cancelled') toast.error(t('app.settings.data.backupFailed'))
    },
  })

  /** Stage the most recent local archive; it replaces the data at next boot. */
  const restoreLast = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null || lastBackupFile === null) {
        throw new Error('no local backup recorded')
      }
      await api.data.restoreData({ file: lastBackupFile })
    },
    onSuccess: () => {
      toast.info(t('app.settings.data.restoreStaged'))
    },
    onError: () => {
      toast.error(t('app.settings.data.restoreFailed'))
    },
  })

  const chooseDirectory = (): void => {
    if (!desktop) return
    void platform.pickDirectory().then((directory) => {
      if (directory === null) return
      savePrefs.mutate({ [CLIENT_KEYS.backupDir]: directory })
    })
  }

  return (
    <SettingCard testId="data-local-backup-panel">
      <SettingCardTitle>{t('app.settings.data.panel.localBackup')}</SettingCardTitle>
      <SettingCardDivider />
      <SettingCardRow testId="data-local-backup-dir-row">
        <SettingCardRowTitle hint={t('app.settings.data.backupDirHint')}>{t('app.settings.data.backupDir')}</SettingCardRowTitle>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <span
            data-part="backup-dir"
            className="ml-1.5 inline-block min-w-0 flex-1 truncate text-right text-[length:var(--fs-13)] text-[color:var(--text-3)]"
          >
            {backupDir ?? t('app.settings.data.backupDirUnset')}
          </span>
          {desktop ? (
            <Button variant="outline" size="sm" data-testid="data-local-backup-dir-pick" onClick={chooseDirectory}>
              {t('app.settings.data.choose')}
            </Button>
          ) : null}
        </div>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-local-backup-actions-row">
        <SettingCardRowTitle hint={t('app.settings.data.localBackupHint')}>{t('app.settings.data.backupNow')}</SettingCardRowTitle>
        <div className="flex gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={backupNow.isPending}
            data-testid="data-local-backup-now"
            onClick={() => backupNow.mutate()}
          >
            {t('app.settings.data.backup')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={restoreLast.isPending || lastBackupFile === null}
            title={lastBackupFile ?? undefined}
            data-testid="data-local-backup-restore"
            onClick={() => void confirmRestore(dialog, t).then((confirmed) => { if (confirmed) restoreLast.mutate() })}
          >
            <FolderOpenIcon />
            {t('app.settings.data.restoreLast')}
          </Button>
        </div>
      </SettingCardRow>
    </SettingCard>
  )
}
