import { useI18n } from '../../i18n/index.js'
import { useSite } from '../../lib/site.js'

/*
 * The open-source band (specs/website R38): a quiet `--bg-subtle` strip with
 * the licence copy and two buttons on the left and, on the right, a mono
 * three-line list of what that means. The buttons appear only when the
 * configuration knows the addresses they point at; the list always stays.
 */

const SOURCE_BUTTON_CLASS =
  'inline-flex h-12 items-center rounded-[14px] bg-[color:var(--text)] px-6 text-base font-semibold text-[color:var(--bg)] transition-colors hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]'

const DEPLOY_BUTTON_CLASS =
  'inline-flex h-12 items-center rounded-[14px] border border-[color:var(--border)] px-6 text-base font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)]'

const BAND_LINES = ['band.line1', 'band.line2', 'band.line3'] as const

/** The open-source band between the claim rows and the FAQ. */
export function OpenSourceBand() {
  const { t } = useI18n()
  const { config } = useSite()
  const hasButtons = config.repositoryUrl !== null || config.docsUrl !== null
  return (
    <section className="border-t border-[color:var(--border)] bg-[color:var(--bg-subtle)] py-24">
      <div className="site-container grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-x-12">
        <div className="lg:col-span-5">
          <h2 className="text-balance text-[32px] font-bold leading-[1.1] text-[color:var(--text)] md:text-[40px]">
            {t('band.title')}
          </h2>
          <p className="mt-4 max-w-[400px] text-base leading-7 text-[color:var(--text-2)]">{t('band.body')}</p>
          {hasButtons && (
            <div className="mt-6 flex flex-wrap gap-4">
              {config.repositoryUrl !== null && (
                <a href={config.repositoryUrl} target="_blank" rel="noopener noreferrer" className={SOURCE_BUTTON_CLASS}>
                  {t('band.source')}
                </a>
              )}
              {config.docsUrl !== null && (
                <a href={config.docsUrl} target="_blank" rel="noopener noreferrer" className={DEPLOY_BUTTON_CLASS}>
                  {t('band.deploy')}
                </a>
              )}
            </div>
          )}
        </div>
        <div className="lg:col-span-7 lg:self-center">
          <ul className="flex flex-col font-mono text-sm leading-7 text-[color:var(--text-2)]">
            {BAND_LINES.map((line) => (
              <li key={line}>{t(line)}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
