import { ChevronDown } from 'lucide-react'

import { useI18n, type Messages } from '../../i18n/index.js'

/*
 * The common questions (specs/website R39 as revised for v3, carrying R12's
 * metrics): a centred title over a single centred column (900px) of native
 * `<details>` cards, no script, keyboard reachable. Nothing sticks (R44,
 * E32 leave no pinned element); the first item ships open; each summary is a
 * 72px row whose chevron turns upside down while the item is open.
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
        <div className="mx-auto max-w-3xl text-center">
          <h2 className="text-balance text-center text-[32px] font-bold leading-none text-[color:var(--text)] md:text-[40px]">
            {t('faq.title')}
          </h2>
          <p className="mt-4 text-[15px] leading-6 text-[color:var(--text-2)] md:text-base">{t('faq.subtitle')}</p>
        </div>
        <div data-part="faq" className="mx-auto mt-12 flex w-full max-w-[900px] flex-col gap-4">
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
