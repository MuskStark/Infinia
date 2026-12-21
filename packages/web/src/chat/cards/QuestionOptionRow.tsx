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
 * Card V-B adds the trailing affordance (Cherry
 * AskUserQuestionComposer.tsx:455-471): `multiple` rows carry a 16px
 * checkbox visual mirroring the hidden input's state (accent fill + check
 * glyph when checked, `--border-strong` outline when not); `single` rows
 * carry a 16px arrow in `--text-3`, hidden until the row is hovered and
 * always visible on the selected row. Both are `aria-hidden` decoration —
 * the semantics stay in the hidden input.
 *
 * Card V-F (audit 2.2; Cherry AskUserQuestionComposer.tsx:443-454): the
 * label and its optional description share one `min-w-0 flex-1` column —
 * the description is a 12px medium `--text-2` line under the label
 * (specs/tools R157), absent when the choice carries none.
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
  /** Optional supplement under the label (card V-F; Cherry's option description). */
  description?: string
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

// Card V-F (Cherry AskUserQuestionComposer.tsx:443-454): the label and the
// optional description share one full-width column; the label keeps its
// 14px semibold line, the description is a 12px medium `--text-2` line.
const LABEL_COLUMN_CLASS = 'min-w-0 flex-1'

const LABEL_CLASS =
  'block text-[length:var(--fs-14)] font-semibold leading-5 text-[color:var(--text)]'

const DESCRIPTION_CLASS =
  'block text-[length:var(--fs-12)] font-medium leading-4 text-[color:var(--text-2)]'

// Card V-B trailing affordances (Cherry AskUserQuestionComposer.tsx:456-471).
const CHECK_CLASS = 'flex size-4 flex-none items-center justify-center rounded-[4px]'

const CHECK_ON_CLASS = 'bg-[color:var(--accent)] text-[color:var(--text-on-accent)]'

const CHECK_OFF_CLASS = 'border border-[color:var(--border-strong)]'

const ARROW_CLASS = 'flex-none text-[color:var(--text-3)] transition-opacity'

const ARROW_SELECTED_CLASS = 'opacity-100'

const ARROW_UNSELECTED_CLASS = 'opacity-0 group-hover:opacity-100'

/** The checkbox check glyph, drawn to our stroke convention. */
function CheckGlyph({ className }: { className: string }): ReactNode {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="m4 8.4 2.9 2.9 5.1-6" />
    </svg>
  )
}

/** The single-choice arrow (Cherry AskUserQuestionComposer's ArrowRight). */
function ArrowRightGlyph({ className }: { className: string }): ReactNode {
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
      className={className}
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  )
}

export function QuestionOptionRow({
  name,
  multiple,
  choiceId,
  index,
  label,
  description,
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
      <span className={LABEL_COLUMN_CLASS}>
        <span data-part="question-option-label" className={LABEL_CLASS}>
          {label}
        </span>
        {description !== undefined ? (
          <span data-part="question-option-description" className={DESCRIPTION_CLASS}>
            {description}
          </span>
        ) : null}
      </span>
      {/* Card V-B (Cherry AskUserQuestionComposer.tsx:456-471): the trailing
          affordance mirrors the hidden input's state; decoration only. */}
      {multiple ? (
        <span
          data-part="question-option-trail"
          aria-hidden="true"
          className={CHECK_CLASS + (checked ? ' ' + CHECK_ON_CLASS : ' ' + CHECK_OFF_CLASS)}
        >
          {checked ? <CheckGlyph className="h-3 w-3" /> : null}
        </span>
      ) : (
        <span
          data-part="question-option-trail"
          aria-hidden="true"
          className={ARROW_CLASS + (checked ? ' ' + ARROW_SELECTED_CLASS : ' ' + ARROW_UNSELECTED_CLASS)}
        >
          <ArrowRightGlyph className="h-4 w-4" />
        </span>
      )}
    </label>
  )
}
