/*
 * Stroke icons for the header pickers (card F2.12). Same geometry contract
 * as the chat layout's icons.tsx: 24x24 viewBox, currentColor stroke, fill
 * none, round joins; colors are never set here. The shield mirrors the
 * sandbox glyph in the ui-v1 mockup (archived outside the repository), the chip the model
 * glyph, the chevron the open affordance on both pills.
 */
import type { ReactNode } from 'react'

function PickerGlyph({ children }: { children: ReactNode }) {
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

/** Shield outline — the sandbox entry (F2.12); colors come from the pill. */
export function ShieldIcon() {
  return (
    <PickerGlyph>
      <path d="M12 3.5 5 6v6c0 4.2 2.9 7.2 7 8.5 4.1-1.3 7-4.3 7-8.5V6l-7-2.5Z" />
    </PickerGlyph>
  )
}

/** Small chevron marking both pills as menu triggers (F2.12). */
export function ChevronDownIcon() {
  return (
    <PickerGlyph>
      <path d="m7 10 5 5 5-5" />
    </PickerGlyph>
  )
}

/**
 * Ascending level bars — the reasoning-effort entry (specs/web R9); the
 * rising steps read as "how hard the model thinks", not volume.
 */
export function ThinkingIcon() {
  return (
    <PickerGlyph>
      <path d="M5 15v2M10 12v5M15 9v8M20 6v11" />
    </PickerGlyph>
  )
}

/**
 * Route glyph — the plan-mode toggle (specs/web R10): two stops joined by a
 * winding path, reading as "map the route first, then travel it".
 */
export function PlanIcon() {
  return (
    <PickerGlyph>
      <circle cx="6.5" cy="7" r="2.5" />
      <circle cx="17.5" cy="17" r="2.5" />
      <path d="M9 7h5.5a3 3 0 0 1 3 3v4M15 17H9.5a3 3 0 0 1-3-3v-4" />
    </PickerGlyph>
  )
}
