import { Notice } from '../components/ui.js'
import { useI18n, type Messages } from '../i18n/index.js'
import { PageShell } from './PagePlaceholder.js'

/*
 * The legal pages (specs/website R30): a 768px column with the draft notice
 * on top, the 40px title, and the sections as headed short paragraphs. Both
 * pages are drafts until legal review; the notice says so.
 */

interface LegalSection {
  titleKey: keyof Messages
  bodyKey: keyof Messages
}

const TERMS_SECTIONS: LegalSection[] = [
  { titleKey: 'legal.terms.scope.title', bodyKey: 'legal.terms.scope.body' },
  { titleKey: 'legal.terms.account.title', bodyKey: 'legal.terms.account.body' },
  { titleKey: 'legal.terms.use.title', bodyKey: 'legal.terms.use.body' },
  { titleKey: 'legal.terms.plugins.title', bodyKey: 'legal.terms.plugins.body' },
  { titleKey: 'legal.terms.property.title', bodyKey: 'legal.terms.property.body' },
  { titleKey: 'legal.terms.warranty.title', bodyKey: 'legal.terms.warranty.body' },
  { titleKey: 'legal.terms.liability.title', bodyKey: 'legal.terms.liability.body' },
  { titleKey: 'legal.terms.changes.title', bodyKey: 'legal.terms.changes.body' },
]

const PRIVACY_SECTIONS: LegalSection[] = [
  { titleKey: 'legal.privacy.collect.title', bodyKey: 'legal.privacy.collect.body' },
  { titleKey: 'legal.privacy.local.title', bodyKey: 'legal.privacy.local.body' },
  { titleKey: 'legal.privacy.models.title', bodyKey: 'legal.privacy.models.body' },
  { titleKey: 'legal.privacy.use.title', bodyKey: 'legal.privacy.use.body' },
  { titleKey: 'legal.privacy.retention.title', bodyKey: 'legal.privacy.retention.body' },
  { titleKey: 'legal.privacy.sharing.title', bodyKey: 'legal.privacy.sharing.body' },
  { titleKey: 'legal.privacy.security.title', bodyKey: 'legal.privacy.security.body' },
  { titleKey: 'legal.privacy.rights.title', bodyKey: 'legal.privacy.rights.body' },
]

function LegalPage({ titleKey, sections }: { titleKey: keyof Messages; sections: LegalSection[] }) {
  const { t } = useI18n()
  return (
    <PageShell titleKey={titleKey}>
      <div className="mx-auto max-w-3xl py-16">
        <Notice kind="info">{t('legal.draftNotice')}</Notice>
        <h1 className="mt-10 text-[40px] font-bold leading-none text-[color:var(--text)]">{t(titleKey)}</h1>
        {sections.map((section) => (
          <section key={section.titleKey}>
            <h2 className="mt-10 text-[18px] font-semibold leading-7 text-[color:var(--text)]">{t(section.titleKey)}</h2>
            <p className="mt-3 text-sm leading-[1.7] text-[color:var(--text-2)]">{t(section.bodyKey)}</p>
          </section>
        ))}
      </div>
    </PageShell>
  )
}

/** `/legal/terms` — the service terms draft. */
export function TermsPage() {
  return <LegalPage titleKey="page.title.terms" sections={TERMS_SECTIONS} />
}

/** `/legal/privacy` — the privacy policy draft. */
export function PrivacyPage() {
  return <LegalPage titleKey="page.title.privacy" sections={PRIVACY_SECTIONS} />
}
