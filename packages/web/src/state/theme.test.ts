// Theme store: the persisted choice must land as html.dark +
// html[data-theme] (both markers are required by the ui theme contract).
// F4.7 adds 'system', resolved through matchMedia at apply time; the quick
// toggle in the nav rail needs the resolved view.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

import { applyTheme, initTheme, resolvedThemeOf, useThemeStore, type ThemeName } from './theme.js'

const ORIGINAL_MATCH_MEDIA = window.matchMedia

function installSystemPreference(dark: boolean): void {
  const stub = ((query: string) => ({
    matches: dark && query.includes('dark'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  Object.defineProperty(window, 'matchMedia', { value: stub, configurable: true, writable: true })
}

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    value: ORIGINAL_MATCH_MEDIA,
    configurable: true,
    writable: true,
  })
  vi.restoreAllMocks()
})

beforeEach(() => {
  document.documentElement.className = ''
  delete document.documentElement.dataset.theme
  useThemeStore.getState().setTheme('light')
})

describe('theme store', () => {
  it('applies dark markers to the document root', () => {
    applyTheme('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('removes them again for light', () => {
    applyTheme('dark')
    applyTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('keeps the document in sync with store changes', () => {
    const stop = initTheme()
    try {
      useThemeStore.getState().setTheme('dark')
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      expect(localStorage.getItem('infinia.theme')).toContain('dark')
    } finally {
      stop()
    }
  })

  // — F4.7: 'system' follows the OS preference —

  it('accepts system as a stored value', () => {
    useThemeStore.getState().setTheme('system')
    expect(useThemeStore.getState().theme).toBe<ThemeName>('system')
  })

  it('resolves system through the system color-scheme preference', () => {
    installSystemPreference(true)
    expect(resolvedThemeOf('system')).toBe('dark')
    installSystemPreference(false)
    expect(resolvedThemeOf('system')).toBe('light')
    // Explicit choices ignore the preference.
    expect(resolvedThemeOf('dark')).toBe('dark')
    expect(resolvedThemeOf('light')).toBe('light')
  })

  it('applies the resolved theme while system is active', () => {
    installSystemPreference(true)
    useThemeStore.getState().setTheme('system')
    const stop = initTheme()
    try {
      expect(document.documentElement.classList.contains('dark')).toBe(true)
      expect(document.documentElement.dataset.theme).toBe('dark')
    } finally {
      stop()
    }
  })
})
