import type { Messages } from '../../i18n/index.js'
import type { ResolvedTheme } from '../../lib/theme.js'

/*
 * The real-app shots and their helpers (specs/website R33, R50). Since the
 * v4 home (2026-12-25) the first screen is the code-drawn canvas (R49) and
 * carries no shot; the four feature rows keep their window images. The
 * `src` always takes the 1x file; the srcSet offers both densities. The
 * workflows files stay in public/shots — the scene set on disk is unchanged.
 */

export const SCENES = ['workflows', 'chat', 'mail', 'transfer', 'store'] as const
export type SceneId = (typeof SCENES)[number]

/** The four feature scenes in page order (R50). */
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
