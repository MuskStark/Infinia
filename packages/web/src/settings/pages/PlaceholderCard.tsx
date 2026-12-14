/*
 * Cherry-style content card for the settings placeholder pages (card U1,
 * specs/web/SPEC.md R72): a white bordered rounded card with a single
 * subdued line in place of the controls. Card U5 / R101 dropped the card's
 * visible title — no in-page heading anywhere in settings (the nav already
 * says where you are, and the content region carries the aria-label).
 * Later cards replace these pages with real content; until then the nav
 * entry must stay honest about having no feature (nothing is faked).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ContentColumn } from '../../app/ContentColumn.js'
import type { SettingsSectionLabelKey } from '../sections.js'

export interface PlaceholderCardProps {
  /** The data-page id, e.g. "voice" → data-page="settings-voice". */
  pageId: string
  /** The page title key (the real Cherry page's main title, R72). */
  titleKey: SettingsSectionLabelKey
}

export function PlaceholderCard({ pageId, titleKey }: { pageId: string; titleKey: SettingsSectionLabelKey }): ReactNode {
  const { t } = useTranslation()
  return (
    // R128 ② (card R9.4): the shared content column owns scrolling, padding
    // and the centred 768px column (the card's max-w-[720px] is gone).
    <ContentColumn data-part="settings-column" data-page={`settings-${pageId}`} width="form">
      <section
        data-part="settings-placeholder-card"
        aria-label={t(titleKey)}
        className="rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] p-5"
      >
        <p data-part="settings-placeholder-note" className="text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.settings.placeholder.notProvided')}
        </p>
      </section>
    </ContentColumn>
  )
}
