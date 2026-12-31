import { useI18n } from '../../i18n/index.js'
import { useSite } from '../../lib/site.js'
import { SectionTitle } from './SectionTitle.js'

/*
 * The open-source band (specs/website R38, titled per R52): a quiet
 * `--bg-subtle` strip with the licence copy and two ink buttons on the left
 * and, on the right, the three mono lines ruled as a numbered list — 01–03,
 * a strong hairline over each row, 12px of air, a 32px number column (the
 * reference's .os-lines). The buttons appear only when the configuration
 * knows the addresses they point at; the list always stays.
 */

const SOURCE_BUTTON_CLASS =
  'inline-flex h-12 items-center rounded-[14px] bg-[color:var(--text)] px-6 text-base font-semibold text-[color:var(--bg)] transition-colors hover:bg-[color:var(--border-strong)] hover:text-[color:var(--bg)]'

const DEPLOY_BUTTON_CLASS =
  'inline-flex h-12 items-center rounded-[14px] border border-[color:var(--border)] px-6 text-base font-semibold text-[color:var(--text)] transition-colors hover:bg-[color:var(--bg-hover)]'

const BAND_LINES = ['band.line1', 'band.line2', 'band.line3'] as const

/** The mono number at the head of each ruled line (the reference's 01–03). */
const LINE_NUMBERS = ['01', '02', '03'] as const

/** The open-source band between the claim rows and the FAQ. */
export function OpenSourceBand() {
  const { t } = useI18n()
  const { config } = useSite()
  const hasButtons = config.repositoryUrl !== null || config.docsUrl !== null
  return (
    <section className="border-t border-[color:var(--border)] bg-[color:var(--bg-subtle)] py-24">
      <div className="site-container grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-x-16">
        <div className="lg:col-span-5">
          <SectionTitle title={t('band.title')} subtitle={t('band.body')} />
          {hasButtons && (
            <div className="flex flex-wrap gap-4">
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
        <div className="lg:col-span-7">
          <ul className="flex flex-col font-mono text-[13px] leading-[1.6] text-[color:var(--text-2)]">
            {BAND_LINES.map((line, index) => (
              <li
                key={line}
                className={`grid grid-cols-[32px_minmax(0,1fr)] items-baseline gap-4 border-t border-[color:var(--border-strong)] py-3 ${
                  index === BAND_LINES.length - 1 ? 'border-b border-b-[color:var(--border-strong)]' : ''
                }`}
              >
                <span className="font-mono text-[13px] text-[color:var(--text-3)]">{LINE_NUMBERS[index]}</span>
                <span>{t(line)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
