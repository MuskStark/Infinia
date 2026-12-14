import { useI18n } from '../i18n/index.js'
import { Link, useDocumentTitle } from '../lib/router.js'

/** The 404 page (specs/website R31): the title and one way back home. */
export function NotFoundPage() {
  const { t } = useI18n()
  useDocumentTitle(t('notFound.title'))
  return (
    <div className="site-container flex flex-col items-center pt-[72px] text-center">
      <h1 className="pt-40 text-[48px] font-bold leading-none text-[color:var(--text)]">{t('notFound.title')}</h1>
      <Link
        to="/"
        role="button"
        className="mt-10 flex h-12 items-center rounded-2xl bg-[color:var(--text)] px-8 text-base font-medium text-[color:var(--bg)] transition-colors hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]"
      >
        {t('notFound.home')}
      </Link>
    </div>
  )
}
