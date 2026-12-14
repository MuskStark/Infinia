interface SectionTitleProps {
  title: string
  /** The subtitle line under the heading (R6: 16px, `--text-2`). */
  subtitle?: string
  /** Overrides the block's bottom margin (R13 keeps its buttons 24px below). */
  className?: string
}

/**
 * The centred heading block of a titled section (specs/website R6): 48px
 * heading (32px below 768px), an optional 16px subtitle, 64px of air before
 * the content (40px on mobile).
 */
export function SectionTitle({ title, subtitle, className = 'mb-10 md:mb-16' }: SectionTitleProps) {
  return (
    <div className={`mx-auto max-w-3xl text-center ${className}`}>
      <h2 className="text-balance text-[32px] font-bold leading-none text-[color:var(--text)] md:text-[48px]">{title}</h2>
      {subtitle !== undefined && subtitle !== '' && (
        <p className="mt-4 text-[15px] leading-6 text-[color:var(--text-2)] md:text-base">{subtitle}</p>
      )}
    </div>
  )
}
