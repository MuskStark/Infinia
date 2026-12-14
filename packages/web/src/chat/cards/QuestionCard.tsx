/*
 * Question card (card F2.9; visual source the ui-v1 mockup (archived outside the repository) screen
 * "s-question" — it reuses the approval card frame with a help icon and a
 * bold question line): question text, one selectable row per choice (radios
 * for `single`, checkboxes for `multiple`), an optional free-text box when
 * `allowFreeText`, and a submit button. Submitting needs at least one of
 * `choiceIds` / `text` (R15); after submit — or when the refetched Question
 * already carries `answer` — everything disables and a "已提交" badge shows.
 *
 * Props-driven: `onAnswer` hands `{choiceIds, text}` to the shell, which owns
 * `POST /api/v1/questions/:id`; the card itself never calls HTTP.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Question, QuestionAnswer } from '@infinia/v2-protocol'

export interface QuestionCardProps {
  /** The Question resource (protocol `QuestionSchema`). */
  question: Question
  /** Called once per submit; the shell answers via POST /questions/:id. */
  onAnswer?: ((answer: QuestionAnswer) => void) | undefined
}

const BUTTON_PRIMARY =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border ' +
  'border-[color:var(--accent)] bg-[color:var(--accent)] px-3.5 text-[length:var(--fs-13)] ' +
  'font-semibold text-[color:var(--text-on-accent)] transition-colors hover:brightness-95 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100'

const INPUT_CLASS =
  'h-4 w-4 flex-none cursor-pointer accent-[color:var(--accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

const TEXTAREA_CLASS =
  'mx-3.5 mt-2 block resize-y rounded-lg border border-[color:var(--border)] ' +
  'bg-[color:var(--bg-subtle)] px-2.5 py-2 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

function HelpIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--accent)]">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M6.2 6.1c.2-1 1-1.6 1.9-1.6 1 0 1.9.8 1.9 1.8 0 .7-.4 1.1-.9 1.5-.5.3-.7.6-.7 1.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="8.3" cy="11.3" r="0.9" fill="currentColor" />
    </svg>
  )
}

/**
 * The answer value always carries `choiceIds` (the protocol `QuestionAnswer`
 * type requires it — the shell maps it onto the optional wire body field);
 * `text` is only attached when the visitor wrote one.
 */
function buildAnswer(choiceIds: readonly string[], text: string): QuestionAnswer {
  const answer: QuestionAnswer = { choiceIds: [...choiceIds] }
  if (text !== '') answer.text = text
  return answer
}

export function QuestionCard({ question, onAnswer }: QuestionCardProps): ReactNode {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<readonly string[]>([])
  const [text, setText] = useState<string>('')
  const [submitted, setSubmitted] = useState<boolean>(false)

  // A Question that already carries `answer` (refetched after POST) renders
  // straight as submitted; a local submit shows the same state immediately.
  const settled =
    submitted || question.answer !== undefined
      ? {
          choiceIds: submitted ? selected : (question.answer?.choiceIds ?? []),
          text: submitted ? text : (question.answer?.text ?? ''),
        }
      : null
  const multiple = question.cardinality === 'multiple'
  const canSubmit = settled === null && (selected.length > 0 || text.trim() !== '')

  const toggle = (choiceId: string): void => {
    setSelected((current) =>
      multiple
        ? current.includes(choiceId)
          ? current.filter((id) => id !== choiceId)
          : [...current, choiceId]
        : [choiceId],
    )
  }

  const submit = (): void => {
    if (!canSubmit) return
    setSubmitted(true)
    onAnswer?.(buildAnswer(selected, text.trim()))
  }

  const answered = settled !== null

  return (
    <section
      data-part="question-card"
      data-question-id={question.id}
      data-answered={answered ? 'true' : 'false'}
      aria-live="polite"
      className={
        'mb-[14px] ml-[38px] rounded-[var(--r-md)] border border-l-[3px] bg-[color:var(--bg)] ' +
        'border-[color:var(--accent-line)] shadow-[var(--shadow-sm)]'
      }
    >
      <div className="flex items-center gap-2 px-3.5 pt-2.5 font-semibold text-[color:var(--text)]">
        <HelpIcon />
        <span data-part="question-heading">{t('app.chat.question.title')}</span>
      </div>
      <div data-part="question-text" className="px-3.5 pt-1.5 font-semibold text-[color:var(--text)]">
        {question.text}
      </div>
      {question.choices.length > 0 ? (
        <div
          data-part="question-choices"
          role="group"
          aria-label={t('app.chat.question.choices.aria')}
          className="grid gap-1.5 px-3.5 pt-2"
        >
          {question.choices.map((choice) => {
            const checked = settled?.choiceIds.includes(choice.id) ?? selected.includes(choice.id)
            return (
              <label
                key={choice.id}
                data-choice-id={choice.id}
                className="flex cursor-pointer items-center gap-2 text-[length:var(--fs-14)] text-[color:var(--text)]"
              >
                <input
                  type={multiple ? 'checkbox' : 'radio'}
                  name={`question-${question.id}`}
                  value={choice.id}
                  checked={checked}
                  disabled={answered}
                  onChange={() => {
                    toggle(choice.id)
                  }}
                  className={INPUT_CLASS}
                />
                <span>{choice.label}</span>
              </label>
            )
          })}
        </div>
      ) : null}
      {question.allowFreeText ? (
        <textarea
          data-part="question-free-text"
          value={settled?.text ?? text}
          placeholder={t('app.chat.question.freeText.placeholder')}
          aria-label={t('app.chat.question.freeText.label')}
          rows={2}
          disabled={answered}
          onChange={(event) => {
            setText(event.target.value)
          }}
          className={TEXTAREA_CLASS}
        />
      ) : null}
      <div data-part="question-actions" className="flex justify-end gap-2 px-3.5 pb-3 pt-2.5">
        {answered ? (
          <span
            data-part="question-submitted"
            role="status"
            className="text-[length:var(--fs-13)] font-semibold text-[color:var(--success)]"
          >
            {t('app.chat.question.submitted')}
          </span>
        ) : null}
        <button
          type="button"
          data-part="question-submit"
          disabled={!canSubmit}
          className={BUTTON_PRIMARY}
          onClick={() => {
            submit()
          }}
        >
          {t('app.chat.question.submit')}
        </button>
      </div>
    </section>
  )
}
