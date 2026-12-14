import { Brain, Folder, GitBranch, ListOrdered, Shield, Table, type LucideIcon } from 'lucide-react'

import { IconBase } from '../../components/ui.js'
import { useI18n, type Messages } from '../../i18n/index.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The "why Infinia" cards (specs/website R11): two columns (one below
 * 768px), each card a 40px icon base beside an 18px title and a description
 * whose key phrase carries the strong underline. The description is three
 * i18n segments so the phrase span is never cut out of a full sentence.
 */

interface WhyCard {
  titleKey: keyof Messages
  beforeKey: keyof Messages
  phraseKey: keyof Messages
  afterKey: keyof Messages
  icon: LucideIcon
  baseClass: string
  iconClass: string
}

const WHY_CARDS: WhyCard[] = [
  {
    titleKey: 'why.card1.title',
    beforeKey: 'why.card1.before',
    phraseKey: 'why.card1.phrase',
    afterKey: 'why.card1.after',
    icon: Folder,
    baseClass: 'bg-[color:var(--info-soft)]',
    iconClass: 'text-[color:var(--info)]',
  },
  {
    titleKey: 'why.card2.title',
    beforeKey: 'why.card2.before',
    phraseKey: 'why.card2.phrase',
    afterKey: 'why.card2.after',
    icon: ListOrdered,
    baseClass: 'bg-[color:var(--violet-soft)]',
    iconClass: 'text-[color:var(--violet)]',
  },
  {
    titleKey: 'why.card3.title',
    beforeKey: 'why.card3.before',
    phraseKey: 'why.card3.phrase',
    afterKey: 'why.card3.after',
    icon: Brain,
    baseClass: 'bg-[color:var(--success-soft)]',
    iconClass: 'text-[color:var(--success)]',
  },
  {
    titleKey: 'why.card4.title',
    beforeKey: 'why.card4.before',
    phraseKey: 'why.card4.phrase',
    afterKey: 'why.card4.after',
    icon: Shield,
    baseClass: 'bg-[color:var(--accent-soft)]',
    iconClass: 'text-[color:var(--accent)]',
  },
  {
    titleKey: 'why.card5.title',
    beforeKey: 'why.card5.before',
    phraseKey: 'why.card5.phrase',
    afterKey: 'why.card5.after',
    icon: GitBranch,
    baseClass: 'bg-[color:var(--danger-soft)]',
    iconClass: 'text-[color:var(--danger)]',
  },
  {
    titleKey: 'why.card6.title',
    beforeKey: 'why.card6.before',
    phraseKey: 'why.card6.phrase',
    afterKey: 'why.card6.after',
    icon: Table,
    baseClass: 'bg-[color:var(--info-soft)]',
    iconClass: 'text-[color:var(--info)]',
  },
]

/** The "why Infinia" section under the open-source band. */
export function WhySection() {
  const { t } = useI18n()
  return (
    <section className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <SectionTitle title={t('why.title')} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {WHY_CARDS.map((card) => {
            const Icon = card.icon
            return (
              <article key={card.titleKey} className="rounded-2xl border border-[color:var(--border)] p-6">
                <div className="flex items-center gap-3">
                  <IconBase size={40} className={`rounded-2xl ${card.baseClass}`}>
                    <Icon size={20} aria-hidden className={card.iconClass} />
                  </IconBase>
                  <h3 className="text-[18px] font-semibold leading-7 text-[color:var(--text)]">{t(card.titleKey)}</h3>
                </div>
                <p className="mt-3 text-sm leading-[1.6] text-[color:var(--text-2)]">
                  {t(card.beforeKey)}
                  <span className="border-b border-[color:var(--border-strong)]">{t(card.phraseKey)}</span>
                  {t(card.afterKey)}
                </p>
              </article>
            )
          })}
        </div>
      </div>
    </section>
  )
}
