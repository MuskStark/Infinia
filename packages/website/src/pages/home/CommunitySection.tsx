import { useI18n } from '../../i18n/index.js'
import { useSite } from '../../lib/site.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The community call (specs/website R13): a `--bg-subtle` section with the
 * heading block, an accent button to the repository's issues and a plain
 * button to the docs. With neither address configured the section is not
 * rendered at all.
 */

/** The R10/R13 accent button; the v2 home page keeps it only here (R38's band dropped it). */
const ACCENT_BUTTON_CLASS =
  'inline-flex h-[54px] items-center justify-center rounded-2xl border border-[color:var(--accent-line)] bg-[color:var(--accent-soft)] px-6 py-3.5 text-base font-semibold text-[color:var(--accent)] transition-colors hover:border-[color:var(--accent)]'

const PLAIN_BUTTON_CLASS =
  'inline-flex h-[54px] items-center justify-center rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] px-6 py-3.5 text-base font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)]'

/** The last home section; the footer follows it. */
export function CommunitySection() {
  const { t } = useI18n()
  const { config } = useSite()
  if (config.repositoryUrl === null && config.docsUrl === null) return null
  const issuesUrl =
    config.repositoryUrl !== null ? `${config.repositoryUrl.replace(/\/+$/, '')}/issues` : null
  return (
    <section className="border-t border-[color:var(--border)] bg-[color:var(--bg-subtle)] py-24">
      <div className="site-container flex flex-col items-center text-center">
        <SectionTitle title={t('community.title')} subtitle={t('community.subtitle')} className="mb-6" />
        <div className="flex flex-wrap items-center justify-center gap-4">
          {issuesUrl !== null && (
            <a href={issuesUrl} target="_blank" rel="noopener noreferrer" className={ACCENT_BUTTON_CLASS}>
              {t('community.issues')}
            </a>
          )}
          {config.docsUrl !== null && (
            <a href={config.docsUrl} target="_blank" rel="noopener noreferrer" className={PLAIN_BUTTON_CLASS}>
              {t('community.docs')}
            </a>
          )}
        </div>
      </div>
    </section>
  )
}
