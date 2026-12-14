// Interface font scale (F4.7 appearance; three tiers for now): default /
// large / xlarge, persisted to localStorage under `infinia.fontScale`. The
// tiers are applied through html[data-font-scale] and resolved in the web
// stylesheet (styles/font-scale.css) by re-declaring the --fs-* design
// tokens — the ui package ships fixed pixel tokens, so the tiers must
// override them on the document root without touching that package.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type FontScale = 'default' | 'large' | 'xlarge'

export const FONT_SCALE_STORAGE_KEY = 'infinia.fontScale'

interface FontScaleState {
  fontScale: FontScale
  setFontScale(scale: FontScale): void
}

export const useFontScaleStore = create<FontScaleState>()(
  persist(
    (set) => ({
      fontScale: 'default',
      setFontScale: (fontScale) => set({ fontScale }),
    }),
    { name: FONT_SCALE_STORAGE_KEY },
  ),
)

export function applyFontScale(scale: FontScale): void {
  document.documentElement.dataset.fontScale = scale
}

/** Applies the current tier and keeps the document in sync; returns undo. */
export function initFontScale(): () => void {
  applyFontScale(useFontScaleStore.getState().fontScale)
  return useFontScaleStore.subscribe((state) => applyFontScale(state.fontScale))
}
