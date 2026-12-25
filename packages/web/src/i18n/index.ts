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

/** The document's `lang` follows the UI language (screen readers, fonts). */
function applyDocumentLanguage(language: AppLanguage): void {
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
}

/** Initialises the shared i18next instance; idempotent across calls. */
export function initI18n(): Promise<I18nInstance> {
  if (initialized !== null) return initialized
  initialized = (async () => {
    // The saved language needs its bundle before the first render (specs/web
    // R86, E179b): only the switch path loaded it, so an app saved as English
    // booted in Chinese until the user switched by hand.
    const language = readStoredLanguage()
    const resources: Record<string, { translation: Record<string, string> }> = { zh: { translation: zh } }
    if (language !== DEFAULT_LANGUAGE) {
      const mod = await import('./locales/en.js')
      resources[language] = { translation: mod.default }
    }
    applyDocumentLanguage(language)
    await i18next.use(initReactI18next).init({
      lng: language,
      fallbackLng: DEFAULT_LANGUAGE,
      resources,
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
  applyDocumentLanguage(language)
  persistLanguage(language)
}

/** The language the UI actually speaks right now; unknown values read as the default. */
export function currentAppLanguage(): AppLanguage {
  return isAppLanguage(i18next.language) ? i18next.language : DEFAULT_LANGUAGE
}
