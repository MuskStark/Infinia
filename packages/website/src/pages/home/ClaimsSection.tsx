import { useI18n, type Messages } from '../../i18n/index.js'

/*
 * The two claim bands (specs/website R43, E31): each takes a full row, the
 * rows separated by a hairline. A band is a centred heading with its note
 * above a row of three equal columns, each column opening with a top hairline
 * and 20px of air. No icons and no colour: type carries the band.
 */

interface ClaimEntry {
  nameKey: keyof Messages
  bodyKey: keyof Messages
}

interface Claim {
  titleKey: keyof Messages
  subtitleKey: keyof Messages
  entries: [ClaimEntry, ClaimEntry, ClaimEntry]
}

const CLAIMS: Claim[] = [
  {
    titleKey: 'claims.band1.title',
    subtitleKey: 'claims.band1.subtitle',
    entries: [
      { nameKey: 'claims.band1.entry1.name', bodyKey: 'claims.band1.entry1.body' },
      { nameKey: 'claims.band1.entry2.name', bodyKey: 'claims.band1.entry2.body' },
      { nameKey: 'claims.band1.entry3.name', bodyKey: 'claims.band1.entry3.body' },
    ],
  },
  {
    titleKey: 'claims.band2.title',
    subtitleKey: 'claims.band2.subtitle',
    entries: [
      { nameKey: 'claims.band2.entry1.name', bodyKey: 'claims.band2.entry1.body' },
      { nameKey: 'claims.band2.entry2.name', bodyKey: 'claims.band2.entry2.body' },
      { nameKey: 'claims.band2.entry3.name', bodyKey: 'claims.band2.entry3.body' },
    ],
  },
]

/** The two claim bands between the feature grid and the open-source band. */
export function ClaimsSection() {
  const { t } = useI18n()
  return (
    <section data-part="claims" className="border-t border-[color:var(--border)] py-24">
      <div className="site-container">
        {CLAIMS.map((claim, index) => (
          <div
            key={claim.titleKey}
            data-part="claim"
            className={index > 0 ? 'border-t border-[color:var(--border)] pt-16' : 'pb-16'}
          >
            <h2 className="text-balance text-center text-[26px] font-[650] leading-[1.15] text-[color:var(--text)] md:text-[32px]">
              {t(claim.titleKey)}
            </h2>
            <p className="mt-3 text-center text-[15px] leading-6 text-[color:var(--text-2)] md:text-base">
              {t(claim.subtitleKey)}
            </p>
            <div className="mt-10 grid grid-cols-1 gap-y-8 lg:grid-cols-3 lg:gap-x-8">
              {claim.entries.map((entry) => (
                <div key={entry.nameKey} data-part="claim-item" className="border-t border-[color:var(--border)] pt-5">
                  <h3 className="text-[17px] font-semibold leading-6 text-[color:var(--text)]">{t(entry.nameKey)}</h3>
                  <p className="mt-2 text-[15px] leading-[1.6] text-[color:var(--text-2)]">{t(entry.bodyKey)}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
