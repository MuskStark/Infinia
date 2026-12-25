/*
 * Question card (card F2.9; card U-D realigns the options to Cherry Studio's
 * AskUserQuestionComposer rows — AGPL-3.0 read-only reference,
 * measurements only): question text, one full-width option row per choice
 * (radios for `single`, checkboxes for `multiple`, numbered circles, 44px
 * minimum height), an optional free-text box when `allowFreeText`, and a
 * submit button. Submitting needs at least one of `choiceIds` / `text`
 * (R15); after submit — or when the refetched Question already carries
 * `answer` — everything disables and a "已提交" badge shows.
 *
 * Props-driven: `onAnswer` hands `{choiceIds, text}` to the shell, which owns
 * `POST /api/v1/questions/:id`; the card itself never calls HTTP.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Question, QuestionAnswer } from '@infinia/v2-protocol'

import { QuestionOptionRow } from './QuestionOptionRow.js'

export interface QuestionCardProps {
  /** The Question resource (protocol `QuestionSchema`). */
  question: Question
  /** Called once per submit; the shell answers via POST /questions/:id. */
  onAnswer?: ((answer: QuestionAnswer) => Promise<unknown> | void) | undefined
}

const BUTTON_PRIMARY =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border ' +
  'border-[color:var(--accent)] bg-[color:var(--accent)] px-3.5 text-[length:var(--fs-13)] ' +
  'font-semibold text-[color:var(--text-on-accent)] transition-colors hover:brightness-95 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100'

const TEXTAREA_CLASS =
  'mt-2 block resize-y rounded-lg border border-[color:var(--border)] ' +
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
    // R5: a failed answer keeps the card as it was before the submit, for a retry.
    void Promise.resolve(onAnswer?.(buildAnswer(selected, text.trim()))).catch(() => setSubmitted(false))
  }

  const answered = settled !== null

  return (
    <section
      data-part="question-card"
      data-question-id={question.id}
      data-answered={answered ? 'true' : 'false'}
      aria-live="polite"
      className={
        // Card V-B (audit 2.1; Cherry AskUserQuestionComposer.tsx:345-352):
        // the ask-user card chrome — 17px radius, 0.5px hairline in --border,
        // 10px inner padding, the translucent 88% --bg ground with backdrop
        // blur, no accent edge, no shadow.
        'mb-[14px] ml-[38px] rounded-[17px] border-[0.5px] border-[color:var(--border)] ' +
        'bg-[color:color-mix(in_srgb,var(--bg)_88%,transparent)] p-2.5 backdrop-blur'
      }
    >
      {/* Card V-F added item (Cherry AskUserQuestionComposer.tsx:362): the
          header rows sit at Cherry's px-1 inside the card's p-2.5 — the
          question text reads 14px from the card edge, not 24px. */}
      <div className="flex items-center gap-2 px-1 pt-2.5 font-semibold text-[color:var(--text)]">
        <HelpIcon />
        <span data-part="question-heading">{t('app.chat.question.title')}</span>
      </div>
      <div data-part="question-text" className="px-1 pt-1.5 font-semibold text-[color:var(--text)]">
        {question.text}
      </div>
      {question.choices.length > 0 ? (
        <div
          data-part="question-choices"
          role="group"
          aria-label={t('app.chat.question.choices.aria')}
          className="grid gap-1.5 pt-2"
        >
          {question.choices.map((choice, index) => {
            const checked = settled?.choiceIds.includes(choice.id) ?? selected.includes(choice.id)
            return (
              <QuestionOptionRow
                key={choice.id}
                name={`question-${question.id}`}
                multiple={multiple}
                choiceId={choice.id}
                index={index}
                label={choice.label}
                {...(choice.description === undefined ? {} : { description: choice.description })}
                checked={checked}
                disabled={answered}
                onToggle={() => {
                  toggle(choice.id)
                }}
              />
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
      <div data-part="question-actions" className="flex justify-end gap-2 pb-3 pt-2.5">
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
