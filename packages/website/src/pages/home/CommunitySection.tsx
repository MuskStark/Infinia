import { useI18n } from '../../i18n/index.js'
import { useSite } from '../../lib/site.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The community call (specs/website R13, titled per R52): a `--bg-subtle`
 * section with the shared left-aligned title block on the container's left
 * edge and, below it, an ink button to the repository's issues and a plain
 * button to the docs. With neither address configured the section is not
 * rendered at all. (R47/E36: the home page keeps no accent — the buttons
 * take the warm ramp.)
 */

/** The ink primary of the ramp (R47); the v4 home page keeps no accent button. */
const ISSUES_BUTTON_CLASS =
  'inline-flex h-[54px] items-center justify-center rounded-2xl bg-[color:var(--text)] px-6 py-3.5 text-base font-semibold text-[color:var(--bg)] transition-[background-color,color,opacity] duration-150 hover:opacity-[0.88]'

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
      <div className="site-container">
        <SectionTitle title={t('community.title')} subtitle={t('community.subtitle')} />
        <div className="flex flex-wrap items-center gap-4">
          {issuesUrl !== null && (
            <a href={issuesUrl} target="_blank" rel="noopener noreferrer" className={ISSUES_BUTTON_CLASS}>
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
