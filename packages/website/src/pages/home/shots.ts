import type { Messages } from '../../i18n/index.js'
import type { ResolvedTheme } from '../../lib/theme.js'

/*
 * The real-app shots and their helpers (specs/website R33). The page shows
 * five scenes since the 2026-12-23 positioning: the workflow canvas leads the
 * first screen (R41) and the four remaining scenes form the feature grid
 * (R42) in order. The `src` always takes the 1x file; the srcSet offers both
 * densities.
 */

export const SCENES = ['workflows', 'chat', 'mail', 'transfer', 'store'] as const
export type SceneId = (typeof SCENES)[number]

/** The scene of the first screen's window shot (R41). */
export const HERO_SCENE: SceneId = 'workflows'

/** The four feature scenes in page order (R42). */
export const FEATURE_SCENES = ['chat', 'mail', 'transfer', 'store'] as const
export type FeatureScene = (typeof FEATURE_SCENES)[number]

/** `/shots/<scene>-<light|dark>-<1x|2x>.webp` (R33); the `src` always takes the 1x file. */
export function shotUrl(scene: SceneId, theme: ResolvedTheme): string {
  return `/shots/${scene}-${theme}-1x.webp`
}

/** The `1x` / `2x` pair of one shot (R33: `srcSet="<1x> 1x, <2x> 2x"`). */
export function shotSrcSet(scene: SceneId, theme: ResolvedTheme): string {
  return `/shots/${scene}-${theme}-1x.webp 1x, /shots/${scene}-${theme}-2x.webp 2x`
}

/** The i18n key of a scene's title, shared by the captions and the image alts. */
export function sceneTitleKey(scene: SceneId): keyof Messages {
  return `scene.${scene}.title`
}
