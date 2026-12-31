import { ChevronDown } from 'lucide-react'

import { useI18n, type Messages } from '../../i18n/index.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The common questions (specs/website R39's list as kept by「首页 v4」,
 * carrying R12's metrics, titled per R52): the shared left-aligned title
 * block above a single 900px column of native `<details>` cards, no script,
 * keyboard reachable. Nothing sticks (R44, E32 leave no pinned element);
 * the first item ships open; each summary is a 72px row whose chevron turns
 * upside down while the item is open. The v4 touch is the walked path: the
 * open row's summary carries a 2px inset line of --path on its left edge —
 * the page's only honey outside the run track (E36).
 */

const QUESTION_NUMBERS = ['1', '2', '3', '4', '5', '6'] as const
type QuestionNumber = (typeof QUESTION_NUMBERS)[number]

const questionKey = (number: QuestionNumber): keyof Messages => `faq.q${number}`
const answerKey = (number: QuestionNumber): keyof Messages => `faq.a${number}`

/** The FAQ section between the open-source band and the community call. */
export function FaqSection() {
  const { t } = useI18n()
  return (
    <section className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <div data-part="faq" className="mx-auto flex w-full max-w-[900px] flex-col">
          <SectionTitle title={t('faq.title')} subtitle={t('faq.subtitle')} />
          <div className="flex flex-col gap-4">
            {QUESTION_NUMBERS.map((number, index) => (
              <details
                key={number}
                open={index === 0}
                className="group overflow-hidden rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)]"
              >
                {/* The open item wears the walked-path line on its left edge. */}
                <summary className="flex h-[72px] cursor-pointer list-none items-center justify-between gap-4 p-6 text-base font-normal leading-6 text-[color:var(--text)] transition-[box-shadow] duration-150 group-open:shadow-[inset_2px_0_0_var(--path)]">
                  {t(questionKey(number))}
                  <ChevronDown
                    size={16}
                    aria-hidden
                    className="shrink-0 text-[color:var(--text-2)] transition-transform duration-200 group-open:rotate-180"
                  />
                </summary>
                <p className="px-6 pb-6 text-sm leading-[1.7] text-[color:var(--text-2)]">{t(answerKey(number))}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
