/*
 * Stroke icons for the provider detail (card W4): the API-key reveal toggle's
 * eye pair. Drawn for this project — web does not depend on lucide-react
 * (same rationale as src/sidebar/icons.tsx): 24x24 viewBox, currentColor
 * stroke, fill none, round joins, no text; colors are never set here.
 */
import type { ReactNode } from 'react'

function ProviderGlyph({ children }: { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Open eye — the key field shows its draft in plain text. */
export function EyeIcon() {
  return (
    <ProviderGlyph>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </ProviderGlyph>
  )
}

/** Eye with a slash — the key field is masked again. */
export function EyeOffIcon() {
  return (
    <ProviderGlyph>
      <path d="M4 4l16 16" />
      <path d="M9.9 5.9A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17.6 17.6 0 0 1-3.2 3.9M14.5 18.2a9.4 9.4 0 0 1-2.5.3C6 18.5 2.5 12 2.5 12a17.5 17.5 0 0 1 3.6-4.2" />
      <path d="M10.1 10.3a3 3 0 0 0 4.1 4.2" />
    </ProviderGlyph>
  )
}
