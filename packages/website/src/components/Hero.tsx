import { Download } from 'lucide-react'

import { useI18n } from '../i18n/index.js'
import { retryShot } from '../lib/retryShot.js'
import { Link } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { useTheme } from '../lib/theme.js'
import { HERO_SCENE, sceneTitleKey, shotSrcSet, shotUrl } from '../pages/home/shots.js'

/*
 * The first screen (specs/website R41, E29): a centred text block — measured
 * headline, subtitle, the honey primary button (the page's single solid
 * accent) with the bordered store button beside it and the meta line under
 * the pair — followed by ONE window shot of the workflow scene with a centred
 * caption joining the scene's title and body. No tab strip, no switching;
 * the page's only entrance animation covers this section once (R44).
 */

export function Hero() {
  const { t } = useI18n()
  const { config } = useSite()
  const { resolved } = useTheme()
  const release = config.release

  return (
    <section className="hero-enter pt-[72px]">
      <div className="site-container pb-8 pt-[72px] text-center md:pb-12 md:pt-[104px]">
        <h1 className="mx-auto max-w-[860px] text-balance text-center text-[36px] font-[650] leading-[1.05] tracking-[-0.025em] text-[color:var(--text)] md:text-[64px]">
          {t('hero.title')}
        </h1>
        <p className="mx-auto mt-5 max-w-[660px] text-center text-base leading-6 text-[color:var(--text-2)] md:text-[18px] md:leading-[30px]">
          {t('hero.subtitle')}
        </p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
          <Link
            to="/download"
            data-part="hero-cta"
            className="flex h-[52px] items-center gap-[10px] rounded-[14px] bg-[color:var(--accent)] px-[28px] text-[17px] font-semibold text-[color:var(--text-on-accent)] transition-colors hover:bg-[color:var(--accent-line)]"
          >
            <Download size={18} aria-hidden />
            {t('hero.download')}
            {release !== null && (
              <span className="opacity-70">{' · '}{t('hero.version', { version: release.version })}</span>
            )}
          </Link>
          <Link
            to="/store"
            className="flex h-[52px] items-center rounded-[14px] border border-[color:var(--border)] px-5 text-[17px] font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)]"
          >
            {t('hero.store')}
          </Link>
        </div>

        <p className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-[color:var(--text-3)]">
          {release !== null && (
            <>
              <span>{t('hero.version', { version: release.version })}</span>
              <span aria-hidden>·</span>
            </>
          )}
          <span>{t('hero.meta.platforms')}</span>
          <span aria-hidden>·</span>
          <span>{t('hero.meta.license')}</span>
        </p>
      </div>

      <div className="site-container pt-8 md:pt-4">
        <figure className="mx-auto w-full max-w-[1120px]">
          <img
            data-part="hero-shot"
            src={shotUrl(HERO_SCENE, resolved)}
            srcSet={shotSrcSet(HERO_SCENE, resolved)}
            width={1440}
            height={900}
            fetchPriority="high"
            decoding="async"
            onError={retryShot}
            alt={t(sceneTitleKey(HERO_SCENE))}
            className="aspect-[16/10] w-full rounded-[14px] border border-[color:var(--border)] bg-[color:var(--bg)] object-cover object-top shadow-[var(--shadow-md)]"
          />
          <figcaption
            data-part="hero-caption"
            className="mx-auto mt-5 max-w-[760px] text-center text-[15px] leading-6 text-[color:var(--text-2)]"
          >
            <span data-part="scene-tag" className="font-mono text-[13px] font-medium text-[color:var(--accent)]">
              {HERO_SCENE}
            </span>
            <span>
              {' '}
              {t(sceneTitleKey(HERO_SCENE))}{' — '}
              {t(`scene.${HERO_SCENE}.body`)}
            </span>
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
