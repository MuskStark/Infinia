/*
 * Chat behaviour settings (specs/web/SPEC.md R8, card W1 + R28): the 默认模型
 * section's real page. It carries the settings `chat` group — the default
 * model picker (list source = the chat header's provider/model catalogs,
 * bound to `chat.defaultModelId`) and the default-sandbox segmented control
 * (bound to `chat.defaultSandbox`); both PATCH only the touched `chat`
 * sub-object (deep-merged server-side, E45/E46) — and the settings `memory`
 * group (S-14 R32): the auto-extract switch and — while extraction is on —
 * the storage-scope select (E9/E10). A failed save only toasts; without an
 * Api the page renders the schema defaults and skips persistence (same
 * discipline as the other settings pages).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import type { SandboxLevel, UpdateSettingsBody } from '@infinia/v2-protocol'
import { Switch, useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import { ModelPicker } from '../chat/header/ModelPicker.js'
import { Hint, Segmented, SettingsRow } from './controls.js'
import { useChatSettings, useAllModelsQuery, useMemorySettings } from './queries.js'
import { useProvidersQuery } from './providers/queries.js'

/** The schema defaults a fresh document carries (agent settings service). */
const FALLBACK_CHAT: { defaultModelId: string | null; defaultSandbox: SandboxLevel } = {
  defaultModelId: null,
  defaultSandbox: 'workspace-write',
}

const SANDBOX_LEVELS: readonly SandboxLevel[] = ['read-only', 'workspace-write', 'full-access']

export function ChatSettingsPage(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  const memory = useMemorySettings(api)
  const chat = useChatSettings(api)
  const models = useAllModelsQuery(api)
  const providers = useProvidersQuery(api)

  /** Persists one settings group; a failure keeps the local choice + toasts. */
  const persist = (patch: UpdateSettingsBody): void => {
    if (api === null) return
    api.settings
      .updateSettings(patch)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.chat.saveFailed'))
      })
  }

  const autoExtract = memory.data?.autoExtract ?? true
  const scope = memory.data?.autoExtractScope ?? 'project'
  const defaultModelId = chat.data?.defaultModelId ?? FALLBACK_CHAT.defaultModelId
  const defaultSandbox = chat.data?.defaultSandbox ?? FALLBACK_CHAT.defaultSandbox
  const modelList = models.data ?? []
  const providerList = providers.data?.items ?? []
  const hasModels = modelList.length > 0

  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the page's max-w-[720px] root is gone).
    <ContentColumn data-part="settings-column" data-page="settings-chat" width="form">
      <h2 data-part="settings-group-title" className="mt-6 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
        {t('app.settings.chat.defaultModel.heading')}
      </h2>
      <div className="mt-2">
        {hasModels ? (
          <SettingsRow label={t('app.settings.chat.defaultModel.label')} hint={t('app.settings.chat.defaultModel.hint')}>
            <ModelPicker
              models={modelList}
              providers={providerList}
              value={defaultModelId}
              defaultModelId={defaultModelId}
              unsetLabel={t('app.settings.chat.defaultModel.unset')}
              onChange={(modelId) => {
                persist({ chat: { defaultModelId: modelId } })
              }}
            />
          </SettingsRow>
        ) : (
          <SettingsRow label={t('app.settings.chat.defaultModel.label')}>
            <p className="text-[length:var(--fs-13)] text-[color:var(--text-2)]">
              {t('app.settings.chat.defaultModel.emptyHint')}
            </p>
            <Link
              data-part="default-model-open-providers"
              to="/settings/$section"
              params={{ section: 'providers' }}
              className="mt-2 inline-block text-[length:var(--fs-13)] text-[color:var(--accent)] underline-offset-2 hover:underline"
            >
              {t('app.settings.chat.defaultModel.openProviders')}
            </Link>
          </SettingsRow>
        )}
      </div>

      <h2 data-part="settings-group-title" className="mt-6 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
        {t('app.settings.chat.defaultSandbox.heading')}
      </h2>
      <div className="mt-2">
        <SettingsRow label={t('app.settings.chat.defaultSandbox.label')} hint={t('app.settings.chat.defaultSandbox.hint')}>
          <Segmented
            testId="default-sandbox"
            value={defaultSandbox}
            options={SANDBOX_LEVELS.map((level) => ({ value: level, label: t(`app.chat.sandbox.${level}` as const) }))}
            onSelect={(value) => {
              persist({ chat: { defaultSandbox: value as SandboxLevel } })
            }}
          />
        </SettingsRow>
      </div>

      <h2 data-part="settings-group-title" className="mt-6 text-[length:var(--fs-15)] font-semibold text-[color:var(--text)]">
        {t('app.settings.memory.heading')}
      </h2>
      <div className="mt-2">
        <SettingsRow label={t('app.settings.memory.autoExtract')} hint={t('app.settings.memory.autoExtractHint')}>
          <Switch
            data-part="memory-extract-switch"
            aria-label={t('app.settings.memory.autoExtract')}
            checked={autoExtract}
            onCheckedChange={(checked: boolean) => {
              persist({ memory: { autoExtract: checked } })
            }}
          />
        </SettingsRow>
        {autoExtract ? (
          <SettingsRow label={t('app.settings.memory.scope')}>
            <Segmented
              testId="memory-scope"
              value={scope}
              options={[
                { value: 'project', label: t('app.settings.memory.scope.project') },
                { value: 'global', label: t('app.settings.memory.scope.global') },
              ]}
              onSelect={(value) => {
                persist({ memory: { autoExtractScope: value === 'global' ? 'global' : 'project' } })
              }}
            />
            <Hint>{t('app.settings.memory.scopeHint')}</Hint>
          </SettingsRow>
        ) : null}
      </div>
    </ContentColumn>
  )
}
