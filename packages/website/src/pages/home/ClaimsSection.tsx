import { useI18n, type Messages } from '../../i18n/index.js'
import { headingWeightClass, SectionTitle } from './SectionTitle.js'

/*
 * The claims index (specs/website R51, E36): one left-aligned heading over a
 * three-row index table — a 48px mono number, the entry's name at 5/12 and
 * its body at 7/12, every row opening with a strong hairline, the last also
 * closing with one; two columns below 820px with the body wrapping to the
 * second. The second claim band became the flows band (`FlowsBand.tsx`).
 */

interface ClaimEntry {
  nameKey: keyof Messages
  bodyKey: keyof Messages
}

const CLAIM_ENTRIES: readonly [ClaimEntry, ClaimEntry, ClaimEntry] = [
  { nameKey: 'claims.band1.entry1.name', bodyKey: 'claims.band1.entry1.body' },
  { nameKey: 'claims.band1.entry2.name', bodyKey: 'claims.band1.entry2.body' },
  { nameKey: 'claims.band1.entry3.name', bodyKey: 'claims.band1.entry3.body' },
]

/** The mono number at the head of each row (R51: 01-03). */
const ROW_NUMBERS = ['01', '02', '03'] as const

/** The claims band between the feature rows and the flows band. */
export function ClaimsSection() {
  const { t, language } = useI18n()
  return (
    <section data-part="claims" className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        <SectionTitle title={t('claims.band1.title')} subtitle={t('claims.band1.subtitle')} />
        <div className="mt-12">
          {CLAIM_ENTRIES.map((entry, index) => (
            <div
              key={entry.nameKey}
              data-part="claim-item"
              className={`grid grid-cols-[48px_minmax(0,5fr)_minmax(0,7fr)] gap-x-8 border-t border-[color:var(--border-strong)] py-6 max-[819px]:grid-cols-[32px_1fr] ${
                index === CLAIM_ENTRIES.length - 1 ? 'border-b border-b-[color:var(--border-strong)]' : ''
              }`}
            >
              <p className="font-mono text-[13px] leading-[1.6] text-[color:var(--text-3)]">{ROW_NUMBERS[index]}</p>
              <h3 className={`text-[20px] leading-[1.35] text-[color:var(--text)] ${headingWeightClass(language)}`}>
                {t(entry.nameKey)}
              </h3>
              <p className="text-[15px] leading-[1.6] text-[color:var(--text-2)] max-[819px]:col-start-2">
                {t(entry.bodyKey)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
