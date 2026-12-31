import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'

import { commonEn } from './segments/common-en.js'
import { commonZh } from './segments/common-zh.js'
import { canvasEn } from './segments/canvas-en.js'
import { canvasZh } from './segments/canvas-zh.js'
import { downloadEn } from './segments/download-en.js'
import { downloadZh } from './segments/download-zh.js'
import { homeEn } from './segments/home-en.js'
import { homeZh } from './segments/home-zh.js'
import { storeEn } from './segments/store-en.js'
import { storeZh } from './segments/store-zh.js'
import { authEn } from './segments/auth-en.js'
import { authZh } from './segments/auth-zh.js'
import { accountEn } from './segments/account-en.js'
import { accountZh } from './segments/account-zh.js'
import { legalEn } from './segments/legal-en.js'
import { legalZh } from './segments/legal-zh.js'

/*
 * Website i18n (specs/website R6, R23): two languages, flat keys, no runtime
 * library. The Chinese tables are the source; every English table is typed as
 * its Chinese counterpart, so a key that is missing in English — or a value
 * of the wrong shape — is a compile error rather than a blank label.
 * `t` interpolates `{{name}}` placeholders. Keys are exact, values are
 * widened to `string` so a translation is never forced to repeat the source
 * text.
 */

export const LANGUAGE_STORAGE_KEY = 'infinia.site.lang'

export const LANGUAGES = ['zh', 'en'] as const
export type Language = (typeof LANGUAGES)[number]
export const DEFAULT_LANGUAGE: Language = 'zh'

/** The full message table; `zh` and `en` both have this shape. */
export const zh = {
  ...commonZh,
  ...canvasZh,
  ...homeZh,
  ...downloadZh,
  ...storeZh,
  ...authZh,
  ...accountZh,
  ...legalZh,
}
export type Messages = { [K in keyof typeof zh]: string }

export const en: { [K in keyof Messages]: string } = {
  ...commonEn,
  ...canvasEn,
  ...homeEn,
  ...downloadEn,
  ...storeEn,
  ...authEn,
  ...accountEn,
  ...legalEn,
}

export const MESSAGES: Record<Language, Messages> = { zh, en }

/** Fills `{{name}}` placeholders; a missing value leaves an empty string. */
export function interpolate(template: string, values: Record<string, string | number> = {}): string {
  return template.replaceAll(/{{\s*([A-Za-z0-9_]+)\s*}}/g, (_match, name: string) => String(values[name] ?? ''))
}

/** The language to start in: the stored choice, else the browser's, else Chinese. */
export function detectLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (stored === 'zh' || stored === 'en') return stored
    const preferred = navigator.language.toLowerCase()
    return preferred.startsWith('zh') ? 'zh' : preferred.startsWith('en') ? 'en' : DEFAULT_LANGUAGE
  } catch {
    return DEFAULT_LANGUAGE
  }
}

interface I18nValue {
  language: Language
  t: (key: keyof Messages, values?: Record<string, string | number>) => string
  changeLanguage: (language: Language) => void
}

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(detectLanguage)

  useEffect(() => {
    document.documentElement.lang = language
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
    } catch {
      // Storage unavailable (private mode): the choice stays for this visit.
    }
  }, [language])

  const value = useMemo<I18nValue>(() => {
    const table = MESSAGES[language]
    return {
      language,
      t: (key, values) => {
        const template = table[key]
        return values === undefined ? template : interpolate(template, values)
      },
      changeLanguage: setLanguage,
    }
  }, [language])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

/** The i18n of the nearest {@link I18nProvider}. */
export function useI18n(): I18nValue {
  const value = useContext(I18nContext)
  if (value === null) throw new Error('useI18n must be used inside <I18nProvider>')
  return value
}
