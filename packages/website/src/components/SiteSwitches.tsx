import { Check, Globe, Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

import { LANGUAGES, type Language, useI18n } from '../i18n/index.js'
import { THEME_CHOICES, type ThemeChoice, useTheme } from '../lib/theme.js'

/*
 * The two header controls (specs/website R22, R23): a three-segment theme
 * pill and a language pill with a two-item menu. Both are plain buttons so
 * they work by click, keyboard and screen reader alike; the menu closes on
 * an outside press, on Escape and on a choice.
 */

const THEME_LABELS: Record<ThemeChoice, 'theme.dark' | 'theme.light' | 'theme.system'> = {
  dark: 'theme.dark',
  light: 'theme.light',
  system: 'theme.system',
}

const THEME_ICONS: Record<ThemeChoice, typeof Sun> = { dark: Moon, light: Sun, system: Monitor }

export const LANGUAGE_LABELS: Record<Language, 'language.zh' | 'language.en'> = { zh: 'language.zh', en: 'language.en' }

/** Short pill text: the current language only. */
const LANGUAGE_SHORT: Record<Language, 'language.short.zh' | 'language.short.en'> = {
  zh: 'language.short.zh',
  en: 'language.short.en',
}

interface ThemeSwitchProps {
  className?: string
  /**
   * `compact` renders icon-only segments with a label each — the header's
   * R53 control; `labeled` keeps the R22 pill with its segment text.
   */
  variant?: 'compact' | 'labeled'
}

export function ThemeSwitch({ className = '', variant = 'labeled' }: ThemeSwitchProps) {
  const { t } = useI18n()
  const { choice, setChoice } = useTheme()
  const compact = variant === 'compact'
  return (
    <div role="group" aria-label={t('theme.label')} className={`flex h-8 shrink-0 items-center rounded-full border border-[color:var(--border)] p-0.5 ${className}`}>
      {THEME_CHOICES.map((option) => {
        const Icon = THEME_ICONS[option]
        const active = option === choice
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            {...(compact ? { 'aria-label': t(THEME_LABELS[option]) } : {})}
            onClick={() => setChoice(option)}
            className={`flex h-7 items-center justify-center rounded-full transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none ${
              compact ? 'w-6' : 'gap-1.5 px-3'
            } ${
              active ? 'bg-[color:var(--bg)] text-[color:var(--text)] shadow-[var(--shadow-sm)]' : 'text-[color:var(--text-2)]'
            }`}
          >
            <Icon size={14} aria-hidden />
            {!compact && <span className="hidden md:inline">{t(THEME_LABELS[option])}</span>}
          </button>
        )
      })}
    </div>
  )
}

interface LanguageSwitchProps {
  className?: string
  /**
   * `compact` keeps only the globe in the pill — the header's R53 control,
   * where the label text would crowd the 390px bar; the menu keeps the two
   * full names either way.
   */
  compact?: boolean
}

export function LanguageSwitch({ className = '', compact = false }: LanguageSwitchProps) {
  const { t, language, changeLanguage } = useI18n()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        aria-label={t('language.label')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className={`flex h-8 items-center gap-1.5 rounded-full border border-[color:var(--border)] text-[13px] font-medium text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none ${
          compact ? 'px-2.5' : 'px-3'
        }`}
      >
        <Globe size={14} aria-hidden />
        {!compact && t(LANGUAGE_SHORT[language])}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={t('language.label')}
          className="absolute right-0 top-full z-50 mt-2 min-w-36 overflow-hidden rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] p-1 shadow-[var(--shadow-md)]"
        >
          {LANGUAGES.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={option === language}
              onClick={() => {
                changeLanguage(option)
                setOpen(false)
              }}
              className="flex h-9 w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-sm text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
            >
              {t(LANGUAGE_LABELS[option])}
              {option === language && <Check size={14} aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
