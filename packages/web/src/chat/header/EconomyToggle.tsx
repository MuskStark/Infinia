/*
 * Economy-mode toggle pill (specs/economy R2, R7): a SessionControls entry
 * rendered after the 子代理模型 pill. The session's `economy` boolean
 * (specs/session R28) flips two things — a system-prompt line and the
 * subagent chain's automatic step — so this pill only PATCHes the session
 * (the optimistic write lives with the caller's hook) and mirrors the
 * value: off it wears the plain pill tone of its siblings, on it wears the
 * app's selected tone (the --accent-soft wash with --accent text, the
 * PlanToggle token in this same row) plus `aria-pressed="true"`. The
 * tooltip carries the fixed help sentence and — only while the automatic
 * step will actually decide (specs/economy R7: economy on, no session pin,
 * no global role, and a candidate exists) — the model it would pick, which
 * the caller passes in as a label or `null`. Presentation mirrors
 * SubagentModelPicker's pill (its shared PILL_CLASS geometry); all copy is
 * i18n.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@infinia/v2-ui'

import { PILL_CLASS } from './SubagentModelPicker.js'

export interface EconomyToggleProps {
  /** The session's `economy` value (specs/session R28); false renders off. */
  on: boolean
  /**
   * specs/economy R7: the label of the model the automatic step would pick,
   * while economy is on and nothing explicit pins the subagent model;
   * `null` keeps the tooltip to the help sentence alone.
   */
  autoModelLabel: string | null
  /** Called with the flipped value (`true` from off, `false` from on). */
  onChange(on: boolean): void
  disabled?: boolean
}

const PILL_MUTED_ICON_CLASS = 'inline-flex shrink-0 text-[color:var(--text-2)]'

/** Coin glyph — the economy entry (R2); colors come from the pill. */
function EconomyGlyph(): ReactNode {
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
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v8" />
      <path d="M9.5 9.5h5" />
      <path d="M9.5 14.5h5" />
    </svg>
  )
}

export function EconomyToggle({ on, autoModelLabel, onChange, disabled = false }: EconomyToggleProps) {
  const { t } = useTranslation()
  return (
    // R2: the help tooltip wraps just the trigger (the SubagentModelPicker
    // pattern); the auto-model sentence rides only while the automatic step
    // will decide (R7).
    <Tooltip
      content={
        autoModelLabel !== null && autoModelLabel !== '' ? (
          <>
            <span className="block">{t('app.chat.header.economy.hint')}</span>
            <span className="block">{t('app.chat.header.economy.autoModel', { model: autoModelLabel })}</span>
          </>
        ) : (
          t('app.chat.header.economy.hint')
        )
      }
    >
      <button
        type="button"
        aria-label={t('app.chat.header.economy.label')}
        aria-pressed={on}
        data-slot="economy-toggle"
        data-part="economy-toggle"
        data-value={on ? 'true' : 'false'}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={[
          PILL_CLASS,
          // R2: on = the existing selected tone (PlanToggle's token in this
          // row); off = the plain pill tone of the sibling pills.
          on
            ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
            : 'text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]',
        ].join(' ')}
      >
        <span className={on ? undefined : PILL_MUTED_ICON_CLASS}>
          <EconomyGlyph />
        </span>
        <span data-part="economy-toggle-label">{t('app.chat.header.economy.label')}</span>
      </button>
    </Tooltip>
  )
}
