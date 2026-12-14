// i18next bootstrap (frontend plan §2.2): zh + en, flat keys. The default
// language (zh) is bundled statically; every other locale is lazy-loaded via
// dynamic import the first time it is switched to. The chosen language is
// persisted to localStorage and restored on the next boot.
import i18next, { type i18n as I18nInstance } from 'i18next'
import { initReactI18next } from 'react-i18next'

import zh from './locales/zh.js'

export const LANGUAGE_STORAGE_KEY = 'infinia.language'

export const SUPPORTED_LANGUAGES = ['zh', 'en'] as const
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number]

export const DEFAULT_LANGUAGE: AppLanguage = 'zh'

let initialized: Promise<I18nInstance> | null = null

function isAppLanguage(value: string | null): value is AppLanguage {
  return value !== null && (SUPPORTED_LANGUAGES as readonly string[]).includes(value)
}

function readStoredLanguage(): AppLanguage {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    return isAppLanguage(stored) ? stored : DEFAULT_LANGUAGE
  } catch {
    return DEFAULT_LANGUAGE
  }
}

function persistLanguage(language: AppLanguage): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
  } catch {
    // Storage unavailable (private mode etc.): the choice stays session-local.
  }
}

/** Loads a non-default locale bundle once; zh is already in memory. */
async function ensureBundle(language: AppLanguage): Promise<void> {
  if (language === DEFAULT_LANGUAGE) return
  if (i18next.hasResourceBundle(language, 'translation')) return
  if (language !== 'en') return // guard until a third locale lands
  const mod = await import('./locales/en.js')
  i18next.addResourceBundle(language, 'translation', mod.default, true, true)
}

/** Initialises the shared i18next instance; idempotent across calls. */
export function initI18n(): Promise<I18nInstance> {
  if (initialized !== null) return initialized
  initialized = (async () => {
    await i18next.use(initReactI18next).init({
      lng: readStoredLanguage(),
      fallbackLng: DEFAULT_LANGUAGE,
      resources: { zh: { translation: zh } },
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
    })
    return i18next
  })()
  return initialized
}

/** Switches the app language, lazy-loading the bundle first, then persists. */
export async function changeAppLanguage(language: AppLanguage): Promise<void> {
  await ensureBundle(language)
  await i18next.changeLanguage(language)
  persistLanguage(language)
}

/** The language the UI actually speaks right now; unknown values read as the default. */
export function currentAppLanguage(): AppLanguage {
  return isAppLanguage(i18next.language) ? i18next.language : DEFAULT_LANGUAGE
}
