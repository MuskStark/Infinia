import { ChevronDown } from 'lucide-react'

import { useI18n, type Messages } from '../../i18n/index.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The common questions (specs/website R12, E5): native `<details>` cards in
 * a 900px column — no script, keyboard reachable. The first item ships open;
 * each summary is a 72px row whose chevron turns upside down while open.
 */

const QUESTION_NUMBERS = ['1', '2', '3', '4', '5', '6'] as const
type QuestionNumber = (typeof QUESTION_NUMBERS)[number]

const questionKey = (number: QuestionNumber): keyof Messages => `faq.q${number}`
const answerKey = (number: QuestionNumber): keyof Messages => `faq.a${number}`

/** The FAQ section between the why cards and the community call. */
export function FaqSection() {
  const { t } = useI18n()
  return (
    <section className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <SectionTitle title={t('faq.title')} />
        <div data-part="faq" className="mx-auto flex max-w-[900px] flex-col gap-4">
          {QUESTION_NUMBERS.map((number, index) => (
            <details
              key={number}
              open={index === 0}
              className="group rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)]"
            >
              <summary className="flex h-[72px] cursor-pointer list-none items-center justify-between gap-4 p-6 text-base font-normal leading-6 text-[color:var(--text)]">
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
    </section>
  )
}
