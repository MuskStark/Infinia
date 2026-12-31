/*
 * 导入数据 panel (specs/web R92 修订 · 数据设置接线卡): a previously exported
 * configuration document comes back — `POST /api/v1/data/import` with
 * `mode:"merge"` (keep unknown keys) or `mode:"replace"` (wipe the store
 * first). The file content is read in the page (the platform's `pickFiles`
 * assembles real File objects on the desktop and in the browser alike) and
 * rides the request body. Both modes confirm first: the request carries the
 * `allowAuthorityChanges` opt-in (RULES R53〔2026-12-29 补 · 安全审查〕), and
 * the dialog says what that means — provider, MCP-server and webhook-trigger
 * records from the file will replace the current ones.
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, useDialog, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../../../chat/session/api.js'
import { SETTINGS_QUERY_KEY, SESSIONS_QUERY_KEY } from '../../../../chat/session/queries.js'
import { usePlatform } from '../../../../platform/PlatformProvider.js'
import { SettingCard, SettingCardDivider, SettingCardRow, SettingCardRowTitle, SettingCardTitle } from '../primitives.js'

export function ImportPanel(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const platform = usePlatform()
  const [mode, setMode] = useState<'merge' | 'replace'>('merge')
  const [pickedFile, setPickedFile] = useState<string | null>(null)

  const run = useMutation({
    mutationFn: async (): Promise<{ imported: number } | null> => {
      if (api === null) throw new Error('ImportPanel requires an ApiProvider above the component.')
      const [file] = await platform.pickFiles({ multiple: false })
      if (file === undefined) return null
      setPickedFile(file.name)
      const data = JSON.parse(await file.text()) as Parameters<typeof api.data.importData>[0]['data']
      return api.data.importData({ data, mode, allowAuthorityChanges: true })
    },
    onSuccess: (result) => {
      if (result === null) return
      toast.success(t('app.settings.data.importDone', { count: result.imported }))
      void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
    },
    onError: () => {
      toast.error(t('app.settings.data.importFailed'))
    },
  })

  const start = (): void => {
    // Both modes confirm (RULES R53): replace wipes every stored key first,
    // merge replaces the authority-bearing records — the dialogs say which.
    const merge = mode !== 'replace'
    void dialog
      .confirm({
        title: merge ? t('app.settings.data.importMergeTitle') : t('app.settings.data.importReplaceTitle'),
        message: merge ? t('app.settings.data.importMergeMessage') : t('app.settings.data.importReplaceMessage'),
        confirmLabel: t('app.settings.data.import'),
        cancelLabel: t('app.common.cancel'),
      })
      .then((confirmed) => {
        if (confirmed) run.mutate()
      })
  }

  return (
    <SettingCard testId="data-import-panel">
      <SettingCardTitle>{t('app.settings.data.panel.import')}</SettingCardTitle>
      <SettingCardDivider />
      <SettingCardRow testId="data-import-file-row">
        <SettingCardRowTitle hint={t('app.settings.data.importHint')}>{t('app.settings.data.importFile')}</SettingCardRowTitle>
        <span data-part="import-file" className="min-w-0 flex-1 truncate text-right text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {pickedFile ?? t('app.settings.data.importFileUnset')}
        </span>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow testId="data-import-mode-row">
        <SettingCardRowTitle hint={t('app.settings.data.importModeHint')}>{t('app.settings.data.importMode')}</SettingCardRowTitle>
        <div className="flex gap-1.5" role="radiogroup" aria-label={t('app.settings.data.importMode')}>
          {(['merge', 'replace'] as const).map((candidate) => (
            <Button
              key={candidate}
              variant={mode === candidate ? 'default' : 'outline'}
              size="sm"
              role="radio"
              aria-checked={mode === candidate}
              data-testid={`data-import-mode-${candidate}`}
              onClick={() => setMode(candidate)}
            >
              {t(`app.settings.data.importMode.${candidate}`)}
            </Button>
          ))}
        </div>
      </SettingCardRow>
      <SettingCardDivider />
      <SettingCardRow>
        <Button variant="outline" size="sm" disabled={run.isPending} data-testid="data-import-run" onClick={start}>
          {t('app.settings.data.import')}
        </Button>
      </SettingCardRow>
    </SettingCard>
  )
}
