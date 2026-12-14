/*
 * The export trio (specs/web R92 修订 · 数据设置接线卡): 导出数据 (the KV
 * configuration document as one JSON file), Markdown 导出 (every session as
 * `exportMarkdown` — into a picked directory on the desktop, one combined
 * download in the browser) and Obsidian (the same markdown writer into
 * `<vault>/Infinia/`). All buttons hit the /api/v1/data/* routes; nothing is
 * faked.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../../../chat/session/queries.js'
import { usePlatform } from '../../../../platform/PlatformProvider.js'
import { patchExtensionGroup } from '../../../extGroups.js'
import { useDataSettingsGroup } from '../../../queries.js'
import { downloadText } from '../download.js'
import { SettingCard, SettingCardDivider, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from '../primitives.js'

/** 导出数据: download the configuration document (no secret keys, R41). */
export function ExportPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()

  const run = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('ExportPanel requires an ApiProvider above the component.')
      const exported = await api.data.exportData()
      const name = `infinia-export-${new Date().toISOString().slice(0, 10)}.json`
      downloadText(name, JSON.stringify(exported, null, 2))
    },
    onSuccess: () => {
      toast.success(t('app.settings.data.exportDone'))
    },
    onError: () => {
      toast.error(t('app.settings.data.exportFailed'))
    },
  })

  return (
    <SettingCard testId="data-export-panel">
      <SettingCardTitle>{t('app.settings.data.panel.exportMenu')}</SettingCardTitle>
      <SettingCardDivider />
      <SettingCardRow testId="data-export-row">
        <SettingCardRowTitle hint={t('app.settings.data.exportHint')}>{t('app.settings.data.exportData')}</SettingCardRowTitle>
        <Button variant="outline" size="sm" disabled={run.isPending} data-testid="data-export-run" onClick={() => run.mutate()}>
          {t('app.settings.data.export')}
        </Button>
      </SettingCardRow>
    </SettingCard>
  )
}

/** Markdown 导出: all sessions as .md files (desktop dir / browser download). */
export function MarkdownExportPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const platform = usePlatform()
  const desktop = platform.capabilities().desktop

  const run = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null) throw new Error('MarkdownExportPanel requires an ApiProvider above the component.')
      if (desktop) {
        const directory = await platform.pickDirectory()
        if (directory === null) return
        const result = await api.data.exportMarkdown({ directory })
        if (result.written !== undefined) {
          toast.success(t('app.settings.data.markdownDone', { count: result.written, directory }))
        }
        return
      }
      const result = await api.data.exportMarkdown({})
      if (result.markdown !== undefined) {
        downloadText(`infinia-sessions-${new Date().toISOString().slice(0, 10)}.md`, result.markdown)
        toast.success(t('app.settings.data.markdownDownloaded'))
      }
    },
    onError: () => {
      toast.error(t('app.settings.data.markdownFailed'))
    },
  })

  return (
    <SettingCard testId="data-markdown-panel">
      <SettingCardTitle>{t('app.settings.data.panel.markdown')}</SettingCardTitle>
      <SettingCardDivider />
      <SettingCardRow testId="data-markdown-row">
        <SettingCardRowTitle hint={t('app.settings.data.markdownHint')}>{t('app.settings.data.markdownExport')}</SettingCardRowTitle>
        <Button variant="outline" size="sm" disabled={run.isPending} data-testid="data-markdown-run" onClick={() => run.mutate()}>
          {t('app.settings.data.export')}
        </Button>
      </SettingCardRow>
    </SettingCard>
  )
}

/** Obsidian: export into `<vault>/Infinia/`, remembering the vault root. */
export function ObsidianPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = usePlatform()
  const dataSettings = useDataSettingsGroup(api)
  const desktop = platform.capabilities().desktop
  const vault = dataSettings.data?.obsidian?.directory ?? null

  const saveVault = useMutation({
    mutationFn: async (directory: string): Promise<void> => {
      if (api === null) throw new Error('ObsidianPanel requires an ApiProvider above the component.')
      const merged = { ...dataSettings.data, obsidian: { directory } }
      await patchExtensionGroup(api, 'ext.data', merged as Record<string, unknown>)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
    },
    onError: () => {
      toast.error(t('app.settings.data.saveFailed'))
    },
  })

  const run = useMutation({
    mutationFn: async (): Promise<void> => {
      if (api === null || vault === null) throw new Error('no vault configured')
      const result = await api.data.exportMarkdown({ directory: `${vault}/Infinia` })
      toast.success(t('app.settings.data.markdownDone', { count: result.written ?? 0, directory: `${vault}/Infinia` }))
    },
    onError: () => {
      toast.error(t('app.settings.data.markdownFailed'))
    },
  })

  const chooseVault = (): void => {
    void platform.pickDirectory().then((directory) => {
      if (directory !== null) saveVault.mutate(directory)
    })
  }

  return (
    <SettingCard testId="data-obsidian-panel">
      <SettingCardTitle>{t('app.settings.data.panel.obsidian')}</SettingCardTitle>
      <SettingCardDivider />
      <SettingCardRow testId="data-obsidian-vault-row">
        <SettingCardRowTitle>{t('app.settings.data.obsidianVault')}</SettingCardRowTitle>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <span data-part="obsidian-vault" className="ml-1.5 inline-block min-w-0 flex-1 truncate text-right text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {vault ?? t('app.settings.data.backupDirUnset')}
          </span>
          <Button variant="outline" size="sm" data-testid="data-obsidian-vault-pick" onClick={chooseVault}>
            {t('app.settings.data.choose')}
          </Button>
        </div>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-obsidian-actions-row">
        <SettingCardRowTitle hint={t('app.settings.data.obsidianHint')}>{t('app.settings.data.obsidianExport')}</SettingCardRowTitle>
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" disabled={run.isPending || vault === null} data-testid="data-obsidian-run" onClick={() => run.mutate()}>
            {t('app.settings.data.export')}
          </Button>
          {desktop ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={vault === null}
              data-testid="data-obsidian-open"
              onClick={() => {
                if (vault === null) return
                void platform.revealInFolder(`${vault}/Infinia`).then((opened) => {
                  if (!opened) toast.error(t('app.settings.data.openFailed'))
                })
              }}
            >
              {t('app.settings.data.open')}
            </Button>
          ) : null}
        </div>
      </SettingCardRow>
    </SettingCard>
  )
}
