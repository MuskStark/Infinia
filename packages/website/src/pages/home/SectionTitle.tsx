import { useI18n, type Language } from '../../i18n/index.js'

/**
 * The heading weight of the site's type (specs/website R46): Chinese 700,
 * Latin 500 — Chinese strokes are dense, and at 500 a heading stops reading
 * as one. Every heading of the home sections picks its weight through this
 * one helper; the language switch re-renders it.
 */
export function headingWeightClass(language: Language): string {
  return language === 'zh' ? 'font-bold' : 'font-medium'
}

interface SectionTitleProps {
  title: string
  /** The subtitle line under the heading (R52: 15px, `--text-2`). */
  subtitle?: string
  /** Overrides the block's bottom margin (R52: 48px, 32px below 768px). */
  className?: string
}

/**
 * The left-aligned title block of a titled home section (specs/website R52):
 * the h2 sits 28px at the container's left edge, the optional 15px subtitle
 * 10px below and at most 40em wide, and 48px of air before the section's
 * content (32px on mobile).
 */
export function SectionTitle({ title, subtitle, className = 'mb-8 md:mb-12' }: SectionTitleProps) {
  const { language } = useI18n()
  return (
    <div className={className}>
      <h2
        className={`text-balance text-[28px] leading-[1.3] text-[color:var(--text)] ${headingWeightClass(language)}`}
      >
        {title}
      </h2>
      {subtitle !== undefined && subtitle !== '' && (
        <p className="mt-[10px] max-w-[40em] text-[15px] leading-6 text-[color:var(--text-2)]">{subtitle}</p>
      )}
    </div>
  )
}
