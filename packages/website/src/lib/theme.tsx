import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react'

/*
 * Theme of the website (specs/website R3, R22). The first paint is covered
 * by `public/theme-init.js`, which runs before any stylesheet or script from
 * the bundle; this provider owns everything after it — the stored choice,
 * the system setting while on "system", and the two switches the ui
 * stylesheet reads (the `dark` class and `data-theme`).
 */

export const THEME_STORAGE_KEY = 'infinia.site.theme'

export const THEME_CHOICES = ['dark', 'light', 'system'] as const
export type ThemeChoice = (typeof THEME_CHOICES)[number]
export type ResolvedTheme = 'dark' | 'light'

function readStoredChoice(): ThemeChoice | null {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'dark' || stored === 'light' || stored === 'system' ? stored : null
  } catch {
    return null
  }
}

export function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** What a choice resolves to right now. */
export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  if (choice === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return choice
}

/** Writes both switches on the document element; returns what it resolved to. */
export function applyTheme(choice: ThemeChoice): ResolvedTheme {
  const resolved = resolveTheme(choice)
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.dataset.theme = resolved
  return resolved
}

interface ThemeValue {
  choice: ThemeChoice
  resolved: ResolvedTheme
  setChoice: (choice: ThemeChoice) => void
}

const ThemeContext = createContext<ThemeValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<ThemeChoice>(readStoredChoice() ?? 'system')
  const [resolved, setResolved] = useState<ResolvedTheme>(() => applyTheme(readStoredChoice() ?? 'system'))

  useEffect(() => {
    setResolved(applyTheme(choice))
    try {
      localStorage.setItem(THEME_STORAGE_KEY, choice)
    } catch {
      // Storage unavailable: the choice lasts for this visit.
    }
  }, [choice])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => setResolved(applyTheme(choice))
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [choice])

  const value = useMemo<ThemeValue>(() => ({ choice, resolved, setChoice }), [choice, resolved])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext)
  if (value === null) throw new Error('useTheme must be used inside <ThemeProvider>')
  return value
}
