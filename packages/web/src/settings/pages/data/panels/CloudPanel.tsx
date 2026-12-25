/*
 * Cloud backup-target panels (specs/web R92 修订 · 数据设置接线卡, specs/
 * settings R41): WebDAV and 坚果云 (which is WebDAV at the fixed service
 * address). The non-secret config rides the `ext.data` group (whole-group
 * PATCH); the password is write-only — saved once through
 * `PUT /api/v1/data/targets/:target/secret`, surfaced as `hasSecret` from
 * `GET /api/v1/data/targets`, never rendered again.
 */
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Input, useDialog, useToast } from '@infinia/v2-ui'

import { confirmRestore } from '../restoreConfirm.js'
import type { ApiError } from '@infinia/v2-client'

import { useOptionalApi } from '../../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../../../chat/session/queries.js'
import { patchExtensionGroup } from '../../../extGroups.js'
import { useDataSettingsGroup } from '../../../queries.js'
import { SettingCard, SettingCardDivider, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from '../primitives.js'

/** Which target the panel edits; the two share every behaviour. */
export type CloudTarget = 'webdav' | 'nutstore'

export function CloudPanel({ target }: { target: CloudTarget }): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const dataSettings = useDataSettingsGroup(api)

  const [url, setUrl] = useState('')
  const [username, setUsername] = useState('')
  const [directory, setDirectory] = useState('infinia')
  const [password, setPassword] = useState('')
  // The stored config seeds the draft whenever it changes (mount, target
  // switch, a saved save). A background refetch re-seeds with the saved
  // values — typing is either already saved or intentionally discarded.
  const webdavConfig = target === 'webdav' ? dataSettings.data?.webdav : undefined
  const nutstoreConfig = target === 'nutstore' ? dataSettings.data?.nutstore : undefined
  useEffect(() => {
    setUrl(webdavConfig?.url ?? '')
    setUsername(webdavConfig?.username ?? nutstoreConfig?.username ?? '')
    setDirectory(webdavConfig?.directory ?? nutstoreConfig?.directory ?? 'infinia')
  }, [webdavConfig?.url, webdavConfig?.username, webdavConfig?.directory, nutstoreConfig?.username, nutstoreConfig?.directory, target])

  const targets = useQuery<{ items: { target: string; configured: boolean; hasSecret: boolean }[] }, ApiError>({
    queryKey: ['data-targets'],
    queryFn: () => {
      if (api === null) throw new Error('CloudPanel requires an ApiProvider above the component.')
      return api.data.listTargets()
    },
    enabled: api !== null,
  })
  const status = targets.data?.items.find((item) => item.target === target)
  const configured = target === 'webdav' ? dataSettings.data?.webdav !== undefined : dataSettings.data?.nutstore !== undefined

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    void queryClient.invalidateQueries({ queryKey: ['data-targets'] })
  }

  const saveConfig = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('CloudPanel requires an ApiProvider above the component.')
      const merged = {
        ...dataSettings.data,
        ...(target === 'webdav'
          ? { webdav: { url: url.trim(), username: username.trim(), directory: directory.trim() || 'infinia' } }
          : { nutstore: { username: username.trim(), directory: directory.trim() || 'infinia' } }),
      }
      await patchExtensionGroup(api, 'ext.data', merged as Record<string, unknown>)
    },
    onSuccess: () => {
      invalidate()
      toast.success(t('app.settings.data.cloudConfigSaved'))
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  const saveSecret = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('CloudPanel requires an ApiProvider above the component.')
      await api.data.setTargetSecret(target, { secret: password })
    },
    onSuccess: () => {
      setPassword('')
      invalidate()
      toast.success(t('app.settings.data.cloudSecretSaved'))
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  const clearSecret = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('CloudPanel requires an ApiProvider above the component.')
      await api.data.clearTargetSecret(target)
    },
    onSuccess: invalidate,
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  const run = useMutation({
    mutationFn: async (action: 'test' | 'backup' | 'restore'): Promise<string> => {
      if (api === null) throw new Error('CloudPanel requires an ApiProvider above the component.')
      if (action === 'test') {
        const result = await api.data.testTarget(target)
        return result.ok ? 'ok' : (result.error ?? 'failed')
      }
      if (action === 'backup') {
        const result = await api.data.backupToTarget(target)
        void result
        return 'backup'
      }
      await api.data.restoreFromTarget(target)
      return 'staged'
    },
    onSuccess: (outcome) => {
      if (outcome === 'ok') toast.success(t('app.settings.data.cloudTestOk'))
      else if (outcome === 'backup') toast.success(t('app.settings.data.cloudBackupDone'))
      else if (outcome === 'staged') toast.info(t('app.settings.data.restoreStaged'))
      else toast.error(t('app.settings.data.cloudTestFailed', { reason: outcome }))
    },
    onError: () => {
      toast.error(t('app.settings.data.cloudActionFailed'))
    },
  })

  const fieldClass = 'w-full max-w-[320px]'
  return (
    <SettingCard testId={`data-cloud-panel-${target}`}>
      <SettingCardTitle>{t(`app.settings.data.panel.${target}`)}</SettingCardTitle>
      {target === 'webdav' ? (
        <>
          <SettingCardDivider />
          <SettingCardRow testId="data-cloud-url-row">
            <SettingCardRowTitle>{t('app.settings.data.cloudUrl')}</SettingCardRowTitle>
            <Input
              className={fieldClass}
              value={url}
              placeholder="https://dav.example.com/dav/"
              onChange={(event) => setUrl(event.target.value)}
              data-testid="data-cloud-url"
            />
          </SettingCardRow>
        </>
      ) : (
        <p className="mt-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]" data-part="nutstore-note">
          {t('app.settings.data.nutstoreNote')}
        </p>
      )}
      <SettingCardDivider />
      <SettingCardRow testId="data-cloud-username-row">
        <SettingCardRowTitle>{t('app.settings.data.cloudUsername')}</SettingCardRowTitle>
        <Input className={fieldClass} value={username} onChange={(event) => setUsername(event.target.value)} data-testid="data-cloud-username" />
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-cloud-directory-row">
        <SettingCardRowTitle>{t('app.settings.data.cloudDirectory')}</SettingCardRowTitle>
        <Input className={fieldClass} value={directory} onChange={(event) => setDirectory(event.target.value)} data-testid="data-cloud-directory" />
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow>
        <Button variant="outline" size="sm" disabled={saveConfig.isPending} data-testid={`data-cloud-save-${target}`} onClick={() => saveConfig.mutate()}>
          {t('app.settings.data.cloudSaveConfig')}
        </Button>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-cloud-secret-row">
        <SettingCardRowTitle hint={t('app.settings.data.cloudSecretHint')}>
          {t('app.settings.data.cloudSecret')}
          {status?.hasSecret === true ? ` · ${t('app.settings.data.cloudSecretStored')}` : ''}
        </SettingCardRowTitle>
        <div className="flex items-center gap-1.5">
          <Input
            className={fieldClass}
            type="password"
            value={password}
            placeholder={status?.hasSecret === true ? t('app.settings.data.cloudSecretPlaceholder') : ''}
            onChange={(event) => setPassword(event.target.value)}
            data-testid={`data-cloud-secret-${target}`}
          />
          <Button variant="outline" size="sm" disabled={password === '' || saveSecret.isPending} onClick={() => saveSecret.mutate()}>
            {t('app.settings.data.cloudSecretSave')}
          </Button>
          {status?.hasSecret === true ? (
            <Button variant="ghost" size="sm" disabled={clearSecret.isPending} onClick={() => clearSecret.mutate()}>
              {t('app.settings.data.cloudSecretClear')}
            </Button>
          ) : null}
        </div>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-cloud-actions-row">
        <SettingCardRowTitle hint={t('app.settings.data.cloudActionsHint')}>{t('app.settings.data.cloudActions')}</SettingCardRowTitle>
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" disabled={!configured || run.isPending} data-testid={`data-cloud-test-${target}`} onClick={() => run.mutate('test')}>
            {t('app.settings.data.cloudTest')}
          </Button>
          <Button variant="outline" size="sm" disabled={!configured || run.isPending} data-testid={`data-cloud-backup-${target}`} onClick={() => run.mutate('backup')}>
            {t('app.settings.data.cloudBackup')}
          </Button>
          <Button variant="outline" size="sm" disabled={!configured || run.isPending} data-testid={`data-cloud-restore-${target}`} onClick={() => void confirmRestore(dialog, t).then((confirmed) => { if (confirmed) run.mutate('restore') })}>
            {t('app.settings.data.restore')}
          </Button>
        </div>
      </SettingCardRow>
    </SettingCard>
  )
}
