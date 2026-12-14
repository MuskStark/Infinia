// Accent colour store (U2 appearance, specs/web/SPEC.md R71): the 主题颜色
// row's pick applies through the `--accent` custom property on the document
// root — the seam packages/ui/src/styles/theme.css already maps `--primary`,
// `--ring` and friends through — so the whole app follows the choice, like
// Cherry Studio's user theme sets `--cs-theme-primary` on its root
// (src/renderer/hooks/useUserTheme.ts). null = the token default (the inline
// override is removed so tokens.css keeps winning). Persisted to localStorage
// under `infinia.accentColor`, same local-first contract as the theme store.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AccentColor = string

export const ACCENT_COLOR_STORAGE_KEY = 'infinia.accentColor'

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/
const SHORT_HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{3}$/

/**
 * Normalises user input to an uppercase `#RRGGBB` string. Accepts the
 * `#`-less and 3-digit shorthands; anything else is rejected (null).
 * Ported from Cherry Studio's ThemeColorPicker (AGPL-3.0).
 */
export function normalizeHexColor(value: string): AccentColor | null {
  let normalized = value.trim()

  if (!normalized) return null

  if (!normalized.startsWith('#')) {
    normalized = `#${normalized}`
  }

  if (SHORT_HEX_COLOR_PATTERN.test(normalized)) {
    normalized = `#${normalized
      .slice(1)
      .split('')
      .map((char) => `${char}${char}`)
      .join('')}`
  }

  if (!HEX_COLOR_PATTERN.test(normalized)) return null

  return normalized.toUpperCase()
}

interface AccentColorState {
  accentColor: AccentColor | null
  setAccentColor(color: AccentColor | null): void
}

/** Paints the accent onto the root; null removes the override. */
export function applyAccentColor(color: AccentColor | null): void {
  const root = document.documentElement
  if (color === null) {
    root.style.removeProperty('--accent')
  } else {
    root.style.setProperty('--accent', color)
  }
}

export const useAccentColorStore = create<AccentColorState>()(
  persist(
    (set) => ({
      accentColor: null,
      setAccentColor: (color) => {
        applyAccentColor(color)
        set({ accentColor: color })
      },
    }),
    { name: ACCENT_COLOR_STORAGE_KEY },
  ),
)

/** Applies the stored choice at boot and keeps the document in sync. */
export function initAccentColor(): () => void {
  applyAccentColor(useAccentColorStore.getState().accentColor)
  return useAccentColorStore.subscribe((state) => applyAccentColor(state.accentColor))
}
