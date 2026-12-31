import { Download } from 'lucide-react'

import { useI18n } from '../i18n/index.js'
import { Link } from '../lib/router.js'
import { useSite } from '../lib/site.js'
import { HeroCanvas } from './hero/HeroCanvas.js'

/*
 * The first screen (specs/website R48, R49): one dot-grid sheet filling the
 * viewport, the canvas as the page. The measured text block sits at the
 * container's left edge — headline, subtitle, the CTA pair and the meta line
 * — while the illustrated run (R49) fills the sheet's right bottom. The
 * primary button is the ink token on the paper (R47: no accent anywhere in
 * the hero); the release version lives in the mono meta line, not the
 * button. The store button leads to the store feature section of this page.
 * The page's single entrance (R54) covers the text block only.
 */

export function Hero() {
  const { t, language } = useI18n()
  const { config } = useSite()
  const release = config.release

  return (
    <section className="hero-sheet">
      <HeroCanvas />
      <div className="hero-copy-layer">
        <div className="site-container">
          <div className="hero-copy">
            {/* R46, R48: Chinese headlines are 700 at 48px, Latin 500 at 44px. */}
            <h1
              className={`hero-rise text-balance leading-[1.2] tracking-normal text-[color:var(--text)] ${
                language === 'zh' ? 'text-[48px] font-bold' : 'text-[44px] font-medium'
              }`}
            >
              {t('hero.title')}
            </h1>
            <p className="hero-rise hero-rise-1 mt-5 text-base leading-[1.75] text-[color:var(--text-2)]">
              {t('hero.subtitle')}
            </p>

            <div className="hero-rise hero-rise-2 mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/download"
                data-part="hero-cta"
                className="flex h-[52px] items-center gap-[10px] rounded-[14px] bg-[color:var(--text)] px-[28px] text-[17px] font-semibold text-[color:var(--bg)] transition-[background-color,color,opacity] duration-150 hover:opacity-[0.88] active:scale-[0.98]"
              >
                <Download size={18} aria-hidden />
                {t('hero.download')}
              </Link>
              <a
                href="#store"
                className="flex h-[52px] items-center rounded-[14px] border border-[color:var(--border)] px-5 text-[17px] font-semibold text-[color:var(--text)] transition-[background-color,border-color,color] duration-150 hover:bg-[color:var(--bg-hover)] active:scale-[0.98]"
              >
                {t('hero.store')}
              </a>
            </div>

            <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[color:var(--text-3)]">
              {release !== null && (
                <>
                  <span className="font-mono">{t('hero.version', { version: release.version })}</span>
                  <span aria-hidden>·</span>
                </>
              )}
              <span>{t('hero.meta.platforms')}</span>
              <span aria-hidden>·</span>
              <span>{t('hero.meta.license')}</span>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
