import { LayoutGrid, MessagesSquare, Puzzle, ShieldCheck, Store, Workflow, type LucideIcon } from 'lucide-react'

import { IconBase } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The feature section (specs/website R9, E4): six shadow-less bordered cards
 * in a three-column grid (two below 1024px, one below 768px). The category
 * colours run info, violet, danger, success, accent, info. Class strings are
 * written out in full per card — Tailwind needs them verbatim in the source.
 */

interface Feature {
  titleKey: keyof Messages
  bodyKey: keyof Messages
  icon: LucideIcon
  baseClass: string
  iconClass: string
}

const FEATURES: Feature[] = [
  {
    titleKey: 'features.card1.title',
    bodyKey: 'features.card1.body',
    icon: MessagesSquare,
    baseClass: 'bg-[color:var(--info-soft)]',
    iconClass: 'text-[color:var(--info)]',
  },
  {
    titleKey: 'features.card2.title',
    bodyKey: 'features.card2.body',
    icon: Puzzle,
    baseClass: 'bg-[color:var(--violet-soft)]',
    iconClass: 'text-[color:var(--violet)]',
  },
  {
    titleKey: 'features.card3.title',
    bodyKey: 'features.card3.body',
    icon: ShieldCheck,
    baseClass: 'bg-[color:var(--danger-soft)]',
    iconClass: 'text-[color:var(--danger)]',
  },
  {
    titleKey: 'features.card4.title',
    bodyKey: 'features.card4.body',
    icon: Workflow,
    baseClass: 'bg-[color:var(--success-soft)]',
    iconClass: 'text-[color:var(--success)]',
  },
  {
    titleKey: 'features.card5.title',
    bodyKey: 'features.card5.body',
    icon: LayoutGrid,
    baseClass: 'bg-[color:var(--accent-soft)]',
    iconClass: 'text-[color:var(--accent)]',
  },
  {
    titleKey: 'features.card6.title',
    bodyKey: 'features.card6.body',
    icon: Store,
    baseClass: 'bg-[color:var(--info-soft)]',
    iconClass: 'text-[color:var(--info)]',
  },
]

/** The "one app" grid under the first screen, separated from it by a hairline. */
export function FeaturesSection() {
  const { t } = useI18n()
  return (
    <section data-part="features" className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <SectionTitle title={t('features.title')} subtitle={t('features.subtitle')} />
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon
            return (
              <article key={feature.titleKey} data-part="feature-card" className="rounded-2xl border border-[color:var(--border)] p-6">
                <IconBase size={48} className={feature.baseClass}>
                  <Icon size={24} aria-hidden className={feature.iconClass} />
                </IconBase>
                <h3 className="mt-6 text-[18px] font-semibold leading-7 text-[color:var(--text)]">{t(feature.titleKey)}</h3>
                <p className="mt-2 text-sm leading-[1.6] text-[color:var(--text-2)]">{t(feature.bodyKey)}</p>
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
