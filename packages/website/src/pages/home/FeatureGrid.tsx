import { useI18n, type Messages } from '../../i18n/index.js'
import { retryShot } from '../../lib/retryShot.js'
import { useTheme } from '../../lib/theme.js'
import { headingWeightClass, SectionTitle } from './SectionTitle.js'
import { FEATURE_SCENES, sceneTitleKey, shotSrcSet, shotUrl, type FeatureScene } from './shots.js'

/*
 * The feature rows (specs/website R50, E35): one ruled row per scene, four
 * rows in order. Each row is a 12-column grid — the scene's copy in a narrow
 * 4/12 column (mono number, title, body, then its two points behind a
 * hairline) beside the real-app shot at 8/12 — one column below 1024px with
 * the shot under the text. No signpost, no card background, shadow or hover;
 * a row is not a button. The hero's store button anchors here (`id="store"`).
 */

/** The i18n keys of a scene's body line and its two bullet points. */
function sceneKeys(scene: FeatureScene): { body: keyof Messages; point1: keyof Messages; point2: keyof Messages } {
  return {
    body: `scene.${scene}.body`,
    point1: `scene.${scene}.point1`,
    point2: `scene.${scene}.point2`,
  }
}

/** The mono number at the head of each row (R50: 01-04). */
const ROW_NUMBERS = ['01', '02', '03', '04'] as const

export function FeatureGrid() {
  const { t, language } = useI18n()
  const { resolved } = useTheme()
  return (
    <section data-part="features" className="py-24">
      <div className="site-container">
        <SectionTitle title={t('features.title')} subtitle={t('features.subtitle')} />
        {FEATURE_SCENES.map((scene, index) => {
          const keys = sceneKeys(scene)
          return (
            <article
              key={scene}
              data-part="feature"
              data-scene={scene}
              id={scene === 'store' ? 'store' : undefined}
              className="grid grid-cols-1 gap-8 border-t border-[color:var(--border)] py-12 lg:grid-cols-12 lg:gap-12"
            >
              <div className="min-w-0 lg:col-span-4">
                <p className="font-mono text-[13px] text-[color:var(--text-3)]">{ROW_NUMBERS[index]}</p>
                <h3
                  className={`mt-3 text-[20px] leading-[1.35] text-[color:var(--text)] ${headingWeightClass(language)}`}
                >
                  {t(sceneTitleKey(scene))}
                </h3>
                <p className="mt-3 text-[15px] leading-[1.6] text-[color:var(--text-2)]">{t(keys.body)}</p>
                {/* The two points of the scene, each on its own line, behind
                    a hairline rule (R50: 20px up, 16px inside). */}
                <div className="mt-5 border-t border-[color:var(--border)] pt-4 text-[13px] leading-[1.7] text-[color:var(--text-3)]">
                  <p>{t(keys.point1)}</p>
                  <p>{t(keys.point2)}</p>
                </div>
              </div>
              <div className="min-w-0 lg:col-span-8">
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
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
