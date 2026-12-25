import { useI18n, type Messages } from '../../i18n/index.js'
import { retryShot } from '../../lib/retryShot.js'
import { useTheme } from '../../lib/theme.js'
import { FEATURE_SCENES, sceneTitleKey, shotSrcSet, shotUrl, type FeatureScene } from './shots.js'

/*
 * The feature grid (specs/website R42, E30): a centred section title over a
 * 2x2 grid (one column below 1024px) of four plain articles in order — the
 * real-app shot on top, then the mono signpost, the title, the body and the
 * two bullet points on one line separated by an interpunct. The articles
 * carry no border, background or shadow, are no buttons and have no hover or
 * opacity states (R44 leaves them motionless).
 */

/** The i18n keys of a scene's body line and its two bullet points. */
function sceneKeys(scene: FeatureScene): { body: keyof Messages; point1: keyof Messages; point2: keyof Messages } {
  return {
    body: `scene.${scene}.body`,
    point1: `scene.${scene}.point1`,
    point2: `scene.${scene}.point2`,
  }
}

export function FeatureGrid() {
  const { t } = useI18n()
  const { resolved } = useTheme()
  return (
    <section data-part="features" className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-balance text-center text-[32px] font-bold leading-none text-[color:var(--text)] md:text-[40px]">
            {t('features.title')}
          </h2>
          <p className="mt-4 text-[15px] leading-6 text-[color:var(--text-2)] md:text-base">{t('features.subtitle')}</p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-2">
          {FEATURE_SCENES.map((scene) => {
            const keys = sceneKeys(scene)
            return (
              <article key={scene} data-part="feature" data-scene={scene} className="flex flex-col">
                <img
                  src={shotUrl(scene, resolved)}
                  srcSet={shotSrcSet(scene, resolved)}
                  width={1440}
                  height={900}
                  loading="lazy"
                  decoding="async"
                  onError={retryShot}
                  alt={t(sceneTitleKey(scene))}
                  className="aspect-[16/10] w-full rounded-xl border border-[color:var(--border)] bg-[color:var(--bg)] object-cover object-top"
                />
                {/* The grid stretches a row's articles equally, so the bullet
                    line sits at the same height under neighbours whose body
                    wraps to a different number of lines. */}
                <div className="mt-6 flex flex-1 flex-col">
                  <span data-part="scene-tag" className="font-mono text-[13px] font-medium text-[color:var(--accent)]">
                    {scene}
                  </span>
                  <h3 className="mt-2 text-[22px] font-[650] leading-[1.3] text-[color:var(--text)]">
                    {t(sceneTitleKey(scene))}
                  </h3>
                  <p className="mt-2 text-base leading-7 text-[color:var(--text-2)]">{t(keys.body)}</p>
                  <p className="mt-auto pt-3 text-sm leading-6 text-[color:var(--text-3)]">
                    {t(keys.point1)}
                    <span aria-hidden>{' · '}</span>
                    {t(keys.point2)}
                  </p>
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
