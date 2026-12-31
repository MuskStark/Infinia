interface InkMarkProps {
  className?: string
}

/**
 * The brand mark of the v4 site (specs/website R53): the infinity knot as a
 * single ink line — `currentColor`, no gradient, no gloss, no shadow — drawn
 * inline so the ramp's `--text` colours it in header and footer alike.
 */
export function InkMark({ className }: InkMarkProps) {
  return (
    <svg viewBox="0 0 256 256" aria-hidden="true" focusable="false" className={className}>
      <path
        d="M128 128C100 79 43 70 34 119C25 169 84 193 128 128C172 63 231 87 222 137C213 186 156 177 128 128"
        fill="none"
        stroke="currentColor"
        strokeWidth={30}
        strokeLinecap="round"
      />
    </svg>
  )
}
