/*
 * Plan-mode toggle (specs/web/SPEC.md R10, card W2 / S-04 R25): a pressed-
 * state pill in the SessionControls row binding the session's interaction
 * mode — plan (read-only research) vs default. Clicking toggles and the
 * caller PATCHes {mode}; the active state reflects the session value and
 * takes the accent. Presentation mirrors the other header pills (design
 * references: Cherry Studio's permission-mode switch, read-only; only the
 * design is taken). Copy is i18n; the controlled value lives with the caller.
 */
import { useTranslation } from 'react-i18next'
import type { SessionMode } from '@infinia/v2-protocol'

import { PlanIcon } from './icons.js'

export interface PlanToggleProps {
  /** The session's interaction mode; `default` renders the pill inactive. */
  value: SessionMode
  /** Called with the flipped mode (`plan` when off, `default` when on). */
  onChange(mode: SessionMode): void
  disabled?: boolean
}

// Card U-B (2026-12-14): the toggle is a top-bar entry like its siblings —
// ConversationTopBarPortal h-7/px-1.5 geometry, 12px medium label. Inactive
// is a borderless ghost (transparent, --bg-hover on hover, --text-2 label
// rising to --text); active keeps the --accent-soft wash with accent text
// and no border (the old border classes drew nothing under `border-0`).
const PILL_CLASS =
  'inline-flex h-[28px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 ' +
  'text-[length:var(--fs-12)] font-medium transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0'

export function PlanToggle({ value, onChange, disabled = false }: PlanToggleProps) {
  const { t } = useTranslation()
  const active = value === 'plan'
  return (
    <button
      type="button"
      aria-label={t('app.chat.picker.plan.label')}
      aria-pressed={active}
      data-slot="plan-toggle"
      data-value={value}
      disabled={disabled}
      onClick={() => {
        onChange(active ? 'default' : 'plan')
      }}
      className={[
        PILL_CLASS,
        active
          ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
          : 'text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)]',
      ].join(' ')}
    >
      <PlanIcon />
      <span data-part="plan-toggle-label">{t('app.chat.picker.plan.on')}</span>
    </button>
  )
}
