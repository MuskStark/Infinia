// Theme store (F4.7 appearance): light/dark/system persisted to localStorage
// under `infinia.theme`. 'system' (the third appearance choice) resolves
// through the OS color-scheme preference at apply time. Applying touches the
// host document — upstream component styles key dark mode off html.dark,
// while tokens.css carries its dark values under [data-theme="dark"], so
// hosts set both (see packages/ui/src/demo/Demo.tsx). The quick toggle in
// the nav rail reads the resolved view and flips between light and dark.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemeName = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'infinia.theme'

interface ThemeState {
  theme: ThemeName
  setTheme(theme: ThemeName): void
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set) => ({
      theme: 'light',
      setTheme: (theme) => set({ theme }),
    }),
    { name: THEME_STORAGE_KEY },
  ),
)

/** The media query carrying the OS color-scheme preference. */
const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(SYSTEM_DARK_QUERY).matches
}

/**
 * The theme actually painted: 'system' resolves through the OS preference,
 * the explicit choices pass through. Pure in its inputs, so tests can pin
 * the resolution without a browser.
 */
export function resolvedThemeOf(theme: ThemeName): ResolvedTheme {
  if (theme === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return theme
}

export function applyTheme(theme: ResolvedTheme): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.dataset.theme = theme
}

/**
 * The quick toggle's entry point: stores the explicit choice (replacing any
 * 'system' setting — the user just picked a side) and paints it right away.
 */
export function setResolvedTheme(theme: ResolvedTheme): void {
  useThemeStore.getState().setTheme(theme)
  applyTheme(theme)
}

/**
 * Applies the current theme (resolving 'system') and keeps the document in
 * sync: store changes re-apply, and while 'system' is active the OS
 * preference flipping re-applies too. Returns the combined undo.
 */
export function initTheme(): () => void {
  const reapply = (): void => applyTheme(resolvedThemeOf(useThemeStore.getState().theme))
  reapply()
  const stopStore = useThemeStore.subscribe(reapply)
  let stopMedia: (() => void) | null = null
  const armMedia = (): void => {
    if (useThemeStore.getState().theme !== 'system') return
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(SYSTEM_DARK_QUERY)
    media.addEventListener('change', reapply)
    stopMedia = () => media.removeEventListener('change', reapply)
  }
  const disarmMedia = (): void => {
    stopMedia?.()
    stopMedia = null
  }
  armMedia()
  const stopArming = useThemeStore.subscribe(() => {
    disarmMedia()
    armMedia()
    reapply()
  })
  return () => {
    stopStore()
    stopArming()
    disarmMedia()
  }
}
