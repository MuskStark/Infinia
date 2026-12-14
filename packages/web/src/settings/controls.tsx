/*
 * Shared form controls for the F4.8/F4.9/F4.10/F4.11 settings pages: the
 * label-left / control-right row from the ui-v1 mockup (archived outside the repository)
 * and the segmented choice control the appearance page uses. Pure markup —
 * colors come from theme tokens, copy arrives via props (i18n stays in the
 * pages).
 */
import type { ReactNode } from 'react'

export const SECTION_TITLE_CLASS =
  'text-[length:var(--fs-22)] font-semibold text-[color:var(--text)]'

// R128 ④ (card R9.4): 13.5px/20 regular label, 12px row padding (was
// 14px medium over 16px padding).
const ROW_CLASS = 'flex items-start gap-4 border-b border-[color:var(--border)] py-3'
const LABEL_CLASS = 'w-[150px] shrink-0 pt-1 text-[length:var(--fs-13-5)] leading-5 font-normal text-[color:var(--text)]'

export function SettingsRow({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): ReactNode {
  return (
    <div data-part="settings-row" className={ROW_CLASS}>
      <div className={LABEL_CLASS}>
        {label}
        {hint !== undefined && hint !== '' ? (
          <span className="mt-0.5 block text-[length:var(--fs-12)] font-normal text-[color:var(--text-3)]">{hint}</span>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

const OPTION_BASE =
  'h-8 cursor-pointer rounded-[var(--r-sm)] border px-3.5 text-[length:var(--fs-13)] transition-colors disabled:cursor-not-allowed disabled:opacity-50'
const OPTION_ON =
  OPTION_BASE +
  ' border-[color:var(--accent)] bg-[color:var(--accent-soft)] font-medium text-[color:var(--text)]'
const OPTION_OFF =
  OPTION_BASE +
  ' border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)]'

export interface SegmentedOption {
  value: string
  label: string
}

/** One segmented choice; the active option renders pressed and highlighted. */
export function Segmented({
  value,
  options,
  onSelect,
  testId,
}: {
  value: string
  options: readonly SegmentedOption[]
  onSelect: (value: string) => void
  testId?: string
}): ReactNode {
  return (
    <div data-testid={testId} className="flex gap-2" role="group">
      {options.map((option) => {
        const on = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            data-value={option.value}
            className={on ? OPTION_ON : OPTION_OFF}
            onClick={() => {
              onSelect(option.value)
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/** Muted hint paragraph under a control. */
export function Hint({ children }: { children: ReactNode }): ReactNode {
  return <p className="mt-1.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]">{children}</p>
}

/** Action button in the pages' standard size (matches the skeleton nav). */
export const ACTION_BUTTON_CLASS =
  'h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-3.5 text-[length:var(--fs-13)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export const PRIMARY_BUTTON_CLASS =
  'h-8 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent)] px-3.5 text-[length:var(--fs-13)] font-medium text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:shadow-[var(--focus)] focus-visible:outline-none'
