/*
 * Question option row (card U-D; visual source Cherry Studio's
 * AskUserQuestionComposer option rows — AGPL-3.0 read-only reference,
 * measurements only): one full-width row per choice, minimum 44px tall,
 * 12px radius, `--bg-hover` on hover, carrying a 32px numbered circle
 * (`--bg-muted`, 13px medium number) and the 14px semibold label. The
 * native radio/checkbox stays in the row (visually hidden) so the
 * single/multiple semantics and keyboard behaviour keep working; a selected
 * row takes the accent treatment (accent ring + tinted ground, the accent
 * indication selections have always had) and its circle flips to accent.
 *
 * Pure display: the row toggles through the caller's `onToggle`.
 */
import type { ReactNode } from 'react'

export interface QuestionOptionRowProps {
  /** Groups the radios of one question (`question-{id}`). */
  name: string
  /** `radio` for single, `checkbox` for multiple cardinality. */
  multiple: boolean
  choiceId: string
  /** 0-based position; the circle shows it 1-based (Cherry's numbering). */
  index: number
  label: string
  checked: boolean
  disabled: boolean
  onToggle(): void
}

const ROW_CLASS =
  'group flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-[12px] border ' +
  'px-3 py-2 text-left transition-colors focus-within:shadow-[var(--focus)] ' +
  'hover:bg-[color:var(--bg-hover)]'

const ROW_SELECTED_CLASS = 'border-[color:var(--accent-line)] bg-[color:var(--accent-soft)]'

const ROW_UNSELECTED_CLASS = 'border-transparent'

const CIRCLE_CLASS =
  'flex size-8 flex-none items-center justify-center rounded-full text-[13px] font-medium'

const CIRCLE_SELECTED_CLASS = 'bg-[color:var(--accent)] text-[color:var(--text-on-accent)]'

const CIRCLE_UNSELECTED_CLASS = 'bg-[color:var(--bg-muted)] text-[color:var(--text-2)]'

const LABEL_CLASS =
  'min-w-0 flex-1 text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]'

export function QuestionOptionRow({
  name,
  multiple,
  choiceId,
  index,
  label,
  checked,
  disabled,
  onToggle,
}: QuestionOptionRowProps): ReactNode {
  return (
    <label
      data-part="question-option"
      data-choice-id={choiceId}
      data-selected={checked ? 'true' : 'false'}
      className={ROW_CLASS + (checked ? ' ' + ROW_SELECTED_CLASS : ' ' + ROW_UNSELECTED_CLASS)}
    >
      {/* Semantics live in the hidden input; the row is the click target. */}
      <input
        type={multiple ? 'checkbox' : 'radio'}
        name={name}
        value={choiceId}
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={CIRCLE_CLASS + (checked ? ' ' + CIRCLE_SELECTED_CLASS : ' ' + CIRCLE_UNSELECTED_CLASS)}
      >
        {index + 1}
      </span>
      <span className={LABEL_CLASS}>{label}</span>
    </label>
  )
}
