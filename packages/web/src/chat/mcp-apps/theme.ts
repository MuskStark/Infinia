/*
 * Host context (specs/mcp R27, card R6.7 §2): `hostContext` is exactly
 * `{displayMode:'inline', availableDisplayModes:['inline'], locale, theme}` —
 * the locale follows the UI language, the theme the resolved theme store
 * value ('system' resolves through the OS preference). Changes propagate via
 * `bridge.setHostContext`, which the SDK turns into
 * `ui/notifications/host-context-changed` diffs.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge'

import { resolvedThemeOf, useThemeStore } from '../../state/theme.js'

/** `en*` reads as English, everything else as Chinese (two locales ship). */
export function localeOf(language: string): 'en' | 'zh' {
  return language.startsWith('en') ? 'en' : 'zh'
}

/** Builds the exact R27 hostContext from a language and a theme name. */
export function hostContextOf(language: string, themeName: Parameters<typeof resolvedThemeOf>[0]): McpUiHostContext {
  return {
    displayMode: 'inline',
    availableDisplayModes: ['inline'],
    locale: localeOf(language),
    theme: resolvedThemeOf(themeName),
  }
}

/**
 * The live host context: subscribes to the theme store and i18next's
 * language changes so the card can push updates into the App.
 */
export function useAppHostContext(): McpUiHostContext {
  const { i18n } = useTranslation()
  const themeName = useThemeStore((state) => state.theme)
  const [language, setLanguage] = useState(i18n.language)
  useEffect(() => {
    const onChange = (): void => {
      setLanguage(i18n.language)
    }
    i18n.on('languageChanged', onChange)
    return () => {
      i18n.off('languageChanged', onChange)
    }
  }, [i18n])
  return hostContextOf(language, themeName)
}
