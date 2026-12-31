import type { ReactNode } from 'react'

import { useI18n, type Messages } from '../i18n/index.js'
import { useDocumentTitle } from '../lib/router.js'

/**
 * The shell every content page starts from: the site container, a top
 * cushion under the sticky header, and the document title. A page whose card has
 * not landed yet renders only this.
 */
export function PageShell({ titleKey, children }: { titleKey: keyof Messages; children?: ReactNode }) {
  const { t } = useI18n()
  useDocumentTitle(t(titleKey))
  return <div className="site-container pt-16">{children}</div>
}

/** Stands in for a page until its card replaces the body. */
export function PagePlaceholder({ titleKey }: { titleKey: keyof Messages }) {
  const { t } = useI18n()
  return (
    <PageShell titleKey={titleKey}>
      <div className="py-24">
        <h1 className="text-[40px] font-bold leading-none text-[color:var(--text)]">{t(titleKey)}</h1>
      </div>
    </PageShell>
  )
}
