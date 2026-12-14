// Placeholder screen for every route of the F0.7 skeleton: the title comes
// from i18n (so language switching works without a reload), and route params
// are interpolated into it. Real pages replace these starting with F1/F2.
// Card U19 (specs/web R118): the root is the shared page scroll container —
// the 404 fallback renders standalone (no shell around it), so it carries
// the viewport height itself.
import { useTranslation } from 'react-i18next'

import { PageScroll } from '../app/PageScroll.js'

export type PageTitleKey =
  | 'page.home.title'
  | 'page.session.title'
  | 'page.workflows.title'
  | 'page.workflow.title'
  | 'page.schedules.title'
  | 'page.extensions.title'
  | 'page.store.title'
  | 'page.settings.title'
  | 'page.about.title'
  | 'page.notFound.title'

export type PageTextKey = PageTitleKey | 'page.notFound.hint' | 'page.store.hint'

export interface PlaceholderPageProps {
  titleKey: PageTitleKey
  /** Optional secondary line under the title (e.g. the 404 hint). */
  descriptionKey?: PageTextKey
  params?: Record<string, string>
}

export function PlaceholderPage({ titleKey, descriptionKey, params }: PlaceholderPageProps) {
  const { t } = useTranslation()
  return (
    <PageScroll as="main" data-page={titleKey} className="app-vh p-8">
      <h1 className="text-lg font-semibold text-foreground">{t(titleKey, params ?? {})}</h1>
      {descriptionKey === undefined ? null : (
        <p className="mt-2 text-sm text-muted-foreground">{t(descriptionKey)}</p>
      )}
    </PageScroll>
  )
}
