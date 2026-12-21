/*
 * The builder card icons (card E2): inline SVGs only, 22px, drawn white by
 * the parent (`currentColor`). Brain = AI generation, branch = condition,
 * play = start, wrench = tools, note = sticky note; the badge icons
 * (exclamation, check, cross) serve the alert / run-status badges.
 */
import type { ReactNode } from 'react'

const BASE = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

export function BrainIcon(): ReactNode {
  return (
    <svg {...BASE}>
      <path d="M9.5 3.5a2.5 2.5 0 0 0-2.45 2 2.6 2.6 0 0 0-2 2.55c0 .5.13.96.36 1.36A2.9 2.9 0 0 0 4 12c0 1.1.6 2.05 1.5 2.55a2.6 2.6 0 0 0 1.55 3.4 2.5 2.5 0 0 0 2.45 2.05c.9 0 1.7-.47 2.15-1.18V4.68A2.5 2.5 0 0 0 9.5 3.5Z" />
      <path d="M14.5 3.5a2.5 2.5 0 0 1 2.45 2 2.6 2.6 0 0 1 2 2.55c0 .5-.13.96-.36 1.36A2.9 2.9 0 0 1 20 12c0 1.1-.6 2.05-1.5 2.55a2.6 2.6 0 0 1-1.55 3.4 2.5 2.5 0 0 1-2.45 2.05c-.9 0-1.7-.47-2.15-1.18" />
      <path d="M12 4.7v14.1" />
    </svg>
  )
}

export function BranchIcon(): ReactNode {
  return (
    <svg {...BASE}>
      <circle cx="6" cy="5" r="2.2" />
      <circle cx="6" cy="19" r="2.2" />
      <circle cx="18" cy="9" r="2.2" />
      <path d="M6 7.2v9.6" />
      <path d="M8.2 5.6c4 .4 7.6 1.3 7.6 3.4v5.6c0 2.1-3.6 3-7.6 3.4" />
    </svg>
  )
}

export function PlayIcon(): ReactNode {
  return (
    <svg {...BASE}>
      <path d="M8 5.5v13l10-6.5-10-6.5Z" fill="currentColor" stroke="none" />
    </svg>
  )
}

export function WrenchIcon(): ReactNode {
  return (
    <svg {...BASE}>
      <path d="M14.7 6.5a4.2 4.2 0 0 0-5.6 5.6L4 17.2a1.8 1.8 0 0 0 2.55 2.55l5.1-5.1a4.2 4.2 0 0 0 5.6-5.6l-2.6 2.6-2.55-2.55 2.6-2.6Z" />
    </svg>
  )
}

export function NoteIcon(): ReactNode {
  return (
    <svg {...BASE}>
      <path d="M5 4.5h14v10l-4.5 5H5v-15Z" />
      <path d="M14.5 19.5V14H19" />
    </svg>
  )
}

export function AlertIcon({ size = 10 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" aria-hidden>
      <path d="M12 5v9" />
      <path d="M12 18.5v.5" />
    </svg>
  )
}

export function CheckIcon({ size = 10 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4.5 12.5 10 18 19.5 6.5" />
    </svg>
  )
}

export function CrossIcon({ size = 10 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}
