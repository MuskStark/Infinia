// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the 模型调用重试 / 智能体行为 /
// 开发者选项 cards follow Cherry Studio's GeneralSettings.tsx (same rows,
// order and copy) — 〔2026-12-13 补 · 用户令「灰色设置全部可调」, specs/web
// R86〕the rows are WIRED: retry to `ext.retry` (specs/settings R38 — the
// composition root's chat factory reads it per request), reply language and
// developer mode to `ext.agent` (R39 — the prompt seam adds a language
// directive next turn; developer mode gates the DevTools entry, specs/desktop
// R29 ⑦). Cherry's 提交署名 row is retired: Infinia's agent produces no git
// commits, so there is nothing to attribute (specs/web R86 〔2026-12-13 补〕).
/*
 * The trailing cards of the general settings page (card U6). The retry master
 * switch defaults off upstream, so its child rows stay hidden until it is on
 * — exactly like upstream's untouched state. A failed save only toasts; the
 * local choice stands until the refetch.
 */
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { AgentSettings, RetrySettings } from '@infinia/v2-protocol'
import { DEFAULT_AGENT_SETTINGS, DEFAULT_RETRY_SETTINGS } from '@infinia/v2-protocol'
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, useToast } from '@infinia/v2-ui'

import { useOptionalApi } from '../../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../../chat/session/queries.js'
import { getDesktopBridge } from '../../platform/desktopBridge.js'
import { useOptionalPlatform } from '../../platform/PlatformProvider.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from '../appearance/primitives.js'
import { SelectRow, SwitchRow } from '../appearance/rows.js'
import { patchExtensionGroup } from '../extGroups.js'
import { useAgentSettings, useAllModelsQuery, useRetrySettings } from '../queries.js'
import { CardTitleWithHint, NumberFieldRow } from './rows.js'

const FOLLOW_MODEL = 'follow'
const FOLLOW_LANGUAGE = 'follow'

/** Whole-group persistence over the loaded group; failure keeps the choice. */
function useGroupPatch<Group extends Record<string, unknown>>(
  name: string,
  loaded: Group | undefined,
  defaults: Group,
): (change: Partial<Group>) => void {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  return (change) => {
    if (api === null) return
    patchExtensionGroup(api, name, { ...(loaded ?? defaults), ...change })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }
}

export function RetryCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const retry = useRetrySettings(api)
  const models = useAllModelsQuery(api)
  const settings = retry.data ?? DEFAULT_RETRY_SETTINGS
  const patch = useGroupPatch<RetrySettings>('ext.retry', retry.data, DEFAULT_RETRY_SETTINGS)

  const commitMaxRetries = (value: number | null): void => {
    if (value === null) return
    patch({ maxRetries: Math.min(10, Math.max(1, Math.round(value))) })
  }

  const modelOptions = [
    { value: FOLLOW_MODEL, label: t('app.settings.general.context.compressModelFollow') },
    ...(models.data ?? []).map((model) => ({ value: model.id, label: model.label === '' ? model.id : model.label })),
  ]

  return (
    <SettingGroup testId="general-retry-card">
      <CardTitleWithHint
        title={t('app.settings.general.sections.retry')}
        hint={t('app.settings.general.retry.description')}
      />
      <SettingDivider />
      <SwitchRow
        testId="general-retry-enabled"
        label={t('app.settings.general.retry.enabled')}
        hint={t('app.settings.general.retry.tooltip')}
        checked={settings.enabled}
        disabled={api === null}
        onCheckedChange={(checked) => patch({ enabled: checked })}
      />
      {settings.enabled ? (
        <>
          <SettingDivider />
          <NumberFieldRow
            testId="general-retry-max"
            label={t('app.settings.general.retry.maxAttempts')}
            value={settings.maxRetries}
            min={1}
            max={10}
            step={1}
            onBlur={commitMaxRetries}
          />
          <SettingDivider />
          <SwitchRow
            testId="general-retry-backoff"
            label={t('app.settings.general.retry.backoff')}
            checked={settings.exponentialBackoff}
            disabled={api === null}
            onCheckedChange={(checked) => patch({ exponentialBackoff: checked })}
          />
          <SettingDivider />
          <SelectRow
            label={t('app.settings.general.retry.fallbackModels')}
            value={settings.fallbackModel ?? FOLLOW_MODEL}
            options={modelOptions}
            className="w-60 max-w-full shrink-0"
            disabled={api === null}
            onValueChange={(value) => {
              patch({ fallbackModel: value === FOLLOW_MODEL ? null : value })
            }}
          />
        </>
      ) : null}
    </SettingGroup>
  )
}

export function AgentCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const agent = useAgentSettings(api)
  const settings = agent.data ?? DEFAULT_AGENT_SETTINGS
  const patch = useGroupPatch<AgentSettings>('ext.agent', agent.data, DEFAULT_AGENT_SETTINGS)
  const custom = settings.replyLanguage !== FOLLOW_LANGUAGE
  // The custom language drafts locally and commits on blur (one PATCH per
  // edit); an empty draft falls back to following the conversation.
  const [languageDraft, setLanguageDraft] = useState<string | null>(null)

  return (
    <SettingGroup testId="general-agent-card">
      <SettingTitle>{t('app.settings.general.sections.agent')}</SettingTitle>
      <SettingDivider />
      <SettingRow testId="general-agent-language">
        <SettingRowTitle hint={t('app.settings.general.agent.languageTip')}>
          {t('app.settings.general.agent.language')}
        </SettingRowTitle>
        <div className="grid w-[448px] max-w-full min-w-0 grid-cols-1 gap-2">
          <Select
            value={custom ? 'custom' : FOLLOW_LANGUAGE}
            onValueChange={(value) => {
              if (value === FOLLOW_LANGUAGE) patch({ replyLanguage: FOLLOW_LANGUAGE })
            }}
          >
            <SelectTrigger
              aria-label={t('app.settings.general.agent.languageCombo')}
              size="sm"
              className="w-full text-[length:var(--fs-13)]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FOLLOW_LANGUAGE} className="text-[length:var(--fs-13)]">
                {t('app.settings.general.agent.languageFollow')}
              </SelectItem>
              <SelectItem value="custom" className="text-[length:var(--fs-13)]">
                {t('app.settings.general.agent.languageCustomOption')}
              </SelectItem>
            </SelectContent>
          </Select>
          <Input
            aria-label={t('app.settings.general.agent.languageCustom')}
            placeholder={t('app.settings.general.agent.languagePlaceholder')}
            disabled={!custom}
            value={languageDraft ?? (custom ? settings.replyLanguage : '')}
            spellCheck={false}
            onBlur={() => {
              if (languageDraft === null) return
              setLanguageDraft(null)
              const value = languageDraft.trim()
              if (value === '') patch({ replyLanguage: FOLLOW_LANGUAGE })
              else if (value !== settings.replyLanguage) patch({ replyLanguage: value })
            }}
            onChange={(event) => {
              setLanguageDraft(event.target.value)
            }}
          />
        </div>
      </SettingRow>
    </SettingGroup>
  )
}

export function DeveloperCard(): ReactNode {
  const { t } = useTranslation()
  const api = useOptionalApi()
  const platform = useOptionalPlatform()
  const agent = useAgentSettings(api)
  const settings = agent.data ?? DEFAULT_AGENT_SETTINGS
  const patch = useGroupPatch<AgentSettings>('ext.agent', agent.data, DEFAULT_AGENT_SETTINGS)
  const isDesktop = platform.capabilities().desktop

  return (
    <SettingGroup testId="general-developer-card">
      <SettingTitle>{t('app.settings.general.sections.developer')}</SettingTitle>
      <SettingDivider />
      <SwitchRow
        testId="general-developer-mode"
        label={t('app.settings.general.developer.mode')}
        hint={t('app.settings.general.developer.tip')}
        checked={settings.developerMode}
        disabled={api === null}
        onCheckedChange={(checked) => patch({ developerMode: checked })}
      />
      {settings.developerMode ? (
        <>
          <SettingDivider />
          <SettingRow testId="general-developer-devtools">
            <SettingRowTitle hint={isDesktop ? undefined : t('app.settings.general.developer.devtoolsBrowser')}>
              {t('app.settings.general.developer.devtools')}
            </SettingRowTitle>
            {isDesktop ? (
              <Button
                type="button"
                variant="outline"
                data-testid="general-devtools-button"
                onClick={() => {
                  void getDesktopBridge()?.openDevTools?.().catch(() => {})
                }}
              >
                {t('app.settings.general.developer.devtoolsOpen')}
              </Button>
            ) : (
              <span className="text-[length:var(--fs-12)] text-[color:var(--text-3)]">
                {t('app.settings.general.developer.devtoolsBrowser')}
              </span>
            )}
          </SettingRow>
        </>
      ) : null}
    </SettingGroup>
  )
}
