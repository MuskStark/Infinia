/*
 * Message translation (specs/web R96〔2026-12-13 修订 · 灰色设置〕, specs/settings
 * R43): the assistant footer's 翻译 button sends the message text through
 * `POST /api/v1/translate`, which runs the 翻译模型 → 快速模型 → 默认模型
 * chain. The target language is the agent's 回复语言 when one is set, else
 * the interface language's own name.
 */
import { useTranslation } from 'react-i18next'
import { extensionGroup, mergeExtensionSettings, AgentSettingsSchema, DEFAULT_AGENT_SETTINGS, type SettingsDocument } from '@infinia/v2-protocol'

import { useOptionalApi } from '../session/api.js'

/** The interface code → the language's name, as the translate prompt names it. */
const UI_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  zh: '中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  pt: 'Português',
  ru: 'Русский',
  it: 'Italiano',
}

/** The interface language's own name; unknown codes read as English. */
export function interfaceLanguageName(language: string | undefined): string {
  const code = (language ?? 'en').split('-')[0]?.toLowerCase() ?? 'en'
  return UI_LANGUAGE_NAMES[code] ?? 'English'
}

/**
 * The language a translation aims at: the agent's fixed 回复语言 when the
 * user set one (`follow` = none), else the interface language.
 */
export function translationTarget(agent: { replyLanguage: string }, uiLanguage: string | undefined): string {
  const reply = agent.replyLanguage.trim()
  return reply !== '' && reply !== 'follow' ? reply : interfaceLanguageName(uiLanguage)
}

/**
 * The translate seam of the message footer; `null` outside an ApiProvider.
 * Reads the settings document per click (the 回复语言 lives there).
 */
export function useMessageTranslate(): ((text: string) => Promise<string>) | null {
  const { i18n } = useTranslation()
  const api = useOptionalApi()
  if (api === null) return null
  return async (text) => {
    const document: SettingsDocument = await api.settings.getSettings()
    const agent = mergeExtensionSettings(
      AgentSettingsSchema,
      DEFAULT_AGENT_SETTINGS,
      extensionGroup(document, 'ext.agent'),
    )
    const result = await api.system.translateText({
      text: text.slice(0, 20_000),
      target: translationTarget(agent, i18n.language),
    })
    return result.text
  }
}
