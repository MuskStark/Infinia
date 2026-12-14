import { Eye, HardDrive, Terminal, type LucideIcon } from 'lucide-react'

import { IconBase } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { useSite } from '../../lib/site.js'

/*
 * The open-source band (specs/website R10): one rounded `--bg-subtle` panel
 * with the licence copy, a coloured button to the repository next to a hint,
 * and three small cards. The button row appears only when the configuration
 * knows a repository.
 */

interface BandCard {
  titleKey: keyof Messages
  bodyKey: keyof Messages
  icon: LucideIcon
  baseClass: string
  iconClass: string
}

const BAND_CARDS: BandCard[] = [
  {
    titleKey: 'band.card1.title',
    bodyKey: 'band.card1.body',
    icon: HardDrive,
    baseClass: 'bg-[color:var(--info-soft)]',
    iconClass: 'text-[color:var(--info)]',
  },
  {
    titleKey: 'band.card2.title',
    bodyKey: 'band.card2.body',
    icon: Eye,
    baseClass: 'bg-[color:var(--success-soft)]',
    iconClass: 'text-[color:var(--success)]',
  },
  {
    titleKey: 'band.card3.title',
    bodyKey: 'band.card3.body',
    icon: Terminal,
    baseClass: 'bg-[color:var(--violet-soft)]',
    iconClass: 'text-[color:var(--violet)]',
  },
]

/** The R10 accent button, shared with the community call (R13). */
export const ACCENT_BUTTON_CLASS =
  'inline-flex h-[54px] items-center justify-center rounded-2xl border border-[color:var(--accent-line)] bg-[color:var(--accent-soft)] px-6 py-3.5 text-base font-semibold text-[color:var(--accent)] transition-colors hover:border-[color:var(--accent)]'

/** The open-source band as its own section under the feature grid. */
export function OpenSourceBand() {
  const { t } = useI18n()
  const { config } = useSite()
  return (
    <section className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <div className="rounded-3xl bg-[color:var(--bg-subtle)] p-6">
          <h2 className="text-[20px] font-semibold leading-7 text-[color:var(--text)]">{t('band.title')}</h2>
          <p className="mt-2 text-sm leading-[1.6] text-[color:var(--text-2)]">{t('band.body')}</p>
          {config.repositoryUrl !== null && (
            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
              <a href={config.repositoryUrl} target="_blank" rel="noopener noreferrer" className={ACCENT_BUTTON_CLASS}>
                {t('band.button')}
              </a>
              <span className="text-sm text-[color:var(--accent)]">{t('band.hint')}</span>
            </div>
          )}
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            {BAND_CARDS.map((card) => {
              const Icon = card.icon
              return (
                <article key={card.titleKey} className="rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] p-6">
                  <IconBase size={40} className={card.baseClass}>
                    <Icon size={20} aria-hidden className={card.iconClass} />
                  </IconBase>
                  <h3 className="mt-4 text-[18px] font-semibold leading-7 text-[color:var(--text)]">{t(card.titleKey)}</h3>
                  <p className="mt-2 text-sm leading-[1.6] text-[color:var(--text-2)]">{t(card.bodyKey)}</p>
                </article>
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
