// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: the page composes Cherry
// Studio's GeneralSettings cards (adapted per card in settings/general/**)
// over the Infinia tokens and the U2 appearance primitives; since card U11 a
// page-tail "Infinia" card carries the two old F4.8 settings Cherry has no
// row for (launch behaviour + default workspace).
/*
 * General settings (card U6, specs/web/SPEC.md R86): Cherry Studio's
 * GeneralSettings page 1:1 — eight cards, no in-page title (R85's rule).
 * 〔2026-12-13 补 · 用户令「灰色设置全部可调」〕every card is wired: 语言
 * (appearance.language), 上下文管理 (`context`), 启动/网络/运行 (`ext.desktop`),
 * 重试 (`ext.retry`), 智能体/开发者 (`ext.agent`) — see the individual cards;
 * rows whose effect needs the desktop shell degrade to a hinted disabled
 * state in the browser. The GeneralInfiniaCard appended at the end (card U11)
 * re-homes the old F4.8 launch-behaviour and default-workspace rows.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, useToast } from '@infinia/v2-ui'

import { ContentColumn } from '../app/ContentColumn.js'
import { useOptionalApi } from '../chat/session/api.js'
import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import { changeAppLanguage, currentAppLanguage, SUPPORTED_LANGUAGES, type AppLanguage } from '../i18n/index.js'
import { SettingDivider, SettingGroup, SettingRow, SettingRowTitle, SettingTitle } from './appearance/primitives.js'
import { ContextManagementCard } from './general/contextCard.js'
import { NetworkCard, RuntimeCard, StartupCard } from './general/generalCards.js'
import { GeneralInfiniaCard } from './general/infiniaCard.js'
import { AgentCard, DeveloperCard, RetryCard } from './general/retryAgentDevCards.js'

/** Flag + native name per supported language (Cherry's appLanguageOptions). */
const LANGUAGE_OPTIONS: ReadonlyArray<{ value: AppLanguage; flag: string; label: string }> = [
  { value: 'zh', flag: '🇨🇳', label: '中文' },
  { value: 'en', flag: '🇺🇸', label: 'English' },
]

function isAppLanguage(value: string): value is AppLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value)
}

/** The 语言 card — its 界面语言 row is the page's one wired control. */
function LanguageCard(): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const api = useOptionalApi()
  const queryClient = useQueryClient()
  // The select shows the language the UI actually speaks (localStorage-backed).
  const language = currentAppLanguage()

  const selectLanguage = (value: string): void => {
    if (!isAppLanguage(value)) return
    changeAppLanguage(value)
      .then(() => {
        if (api === null) return undefined
        return api.settings.updateSettings({ appearance: { language: value } }).then(() => {
          void queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })
        })
      })
      .catch(() => {
        toast.error(t('app.settings.general.saveFailed'))
      })
  }

  return (
    <SettingGroup testId="general-language-card">
      <SettingTitle>{t('app.settings.general.languageCard')}</SettingTitle>
      <SettingDivider />
      <SettingRow testId="general-language-row">
        <SettingRowTitle>{t('app.settings.general.interfaceLanguage')}</SettingRowTitle>
        <div className="w-full max-w-60 min-w-0">
          <Select value={language} onValueChange={selectLanguage}>
            <SelectTrigger
              size="sm"
              className="w-full text-[length:var(--fs-13)]"
              aria-label={LANGUAGE_OPTIONS.find((lang) => lang.value === language)?.label}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="text-[length:var(--fs-13)]">
              {LANGUAGE_OPTIONS.map((lang) => (
                <SelectItem key={lang.value} value={lang.value} className="text-[length:var(--fs-13)]">
                  <span className="flex items-center gap-2">
                    <span role="img" aria-label={lang.flag}>
                      {lang.flag}
                    </span>
                    {lang.label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SettingRow>
    </SettingGroup>
  )
}

export function GeneralPage(): ReactNode {
  return (
    // R128 ② (card R9.4): the section body is the shared content column —
    // it owns the scrolling, the padding and the centred 768px column; the
    // cards stack 28px apart (the page's old max-w-5xl/gap-8 wrapper is
    // gone).
    <ContentColumn data-part="settings-column" data-page="settings-general" width="form" gap="cards">
      <LanguageCard />
      <StartupCard />
      <NetworkCard />
      <RuntimeCard />
      <ContextManagementCard />
      <RetryCard />
      <AgentCard />
      <DeveloperCard />
      <GeneralInfiniaCard />
    </ContentColumn>
  )
}
