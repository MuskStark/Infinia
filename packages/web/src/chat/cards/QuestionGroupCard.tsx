/*
 * Question group card (specs/web/SPEC.md; card F2.9/C27 — one ask-user call
 * asking 1–4 questions shares a `groupId`; visual design after Cherry Studio
 * `src/renderer/components/chat/messages/tools/agent/AskUserQuestionCard.tsx`,
 * AGPL-3.0, read-only reference — design only, no non-trivial code or class
 * strings copied; all styling uses our design/ui-v1 tokens): the card shows
 * ONE member at a time with previous/next navigation and a "current / total"
 * position pill in a bottom bar, the member's `header` as a small badge
 * before the question text, and the same option controls as the single
 * QuestionCard (radios / checkboxes / free text). Submit stays disabled
 * until every member is answered or skipped (per-member "Skip" link) and
 * then hands the WHOLE group to `onAnswerQuestions` in one call — answered
 * members as `{questionId, choiceIds, text?}`, unanswered ones as
 * `{questionId, skipped: true}` (uncovered members would hang until the
 * group timeout); members already carrying a view `answer` are settled
 * server-side and stay out of the payload. Afterwards — or when every
 * member already carries an answer on a replayed session — the card
 * collapses to the completed view: one row per member with a check icon in
 * an accent box showing the joined labels / free text, or 已跳过.
 *
 * Props-driven like the single card: the card never calls HTTP; the shell
 * owns `POST /api/v1/questions/batch` (S-15 R42).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BatchAnswerItem, Question, QuestionAnswer } from '@infinia/v2-protocol'

import { QuestionOptionRow } from './QuestionOptionRow.js'

export interface QuestionGroupCardProps {
  /** Every Question of one ask-user group, ordered by `index` (ask order). */
  questions: readonly Question[]
  /** Called once per submit with one item per member; shell owns the batch route. */
  onAnswerQuestions?: ((answers: readonly BatchAnswerItem[]) => Promise<unknown> | void) | undefined
}

const BUTTON_PRIMARY =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--r-sm)] border ' +
  'border-[color:var(--accent)] bg-[color:var(--accent)] px-3.5 text-[length:var(--fs-13)] ' +
  'font-semibold text-[color:var(--text-on-accent)] transition-colors hover:brightness-95 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:brightness-100'

// Card V-B (audit 2.6; Cherry AskUserQuestionComposer.tsx:368-395): the pager
// buttons are 28px ghost icon buttons — transparent ground, --bg-hover on
// hover, a 16px chevron glyph, same disabled treatment as the other buttons.
const NAV_BUTTON_CLASS =
  'flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-[var(--r-sm)] ' +
  'border-0 bg-transparent p-0 text-[color:var(--text-2)] transition-colors ' +
  'hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent'

// The position slot between the pager buttons: plain "current / total" at the
// 12px size in a centred min-w slot (Cherry `text-xs min-w-11`) — no pill.
const POSITION_CLASS =
  'min-w-[44px] text-center text-[length:var(--fs-12)] text-[color:var(--text-2)]'

const SKIP_CLASS =
  'cursor-pointer rounded-[var(--r-sm)] px-2 py-1 text-[length:var(--fs-13)] text-[color:var(--text-2)] ' +
  'transition-colors hover:text-[color:var(--text)] aria-pressed:text-[color:var(--accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

// Same tokens as the single card's textarea, but no horizontal margin: the
// group body already carries the card padding.
const TEXTAREA_CLASS =
  'mt-2 block w-full resize-y rounded-lg border border-[color:var(--border)] ' +
  'bg-[color:var(--bg-subtle)] px-2.5 py-2 text-[length:var(--fs-13)] ' +
  'text-[color:var(--text)] placeholder:text-[color:var(--text-3)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

const BADGE_CLASS =
  'flex-none rounded-full bg-[color:var(--bg-muted)] px-2 py-0.5 ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-2)]'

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

function CheckIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 flex-none text-[color:var(--accent)]">
      <circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="m5.2 8.2 2 2 3.6-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Pager chevrons (card V-B, Cherry AskUserQuestionComposer's ChevronLeft/Right). */
function ChevronLeftIcon(): ReactNode {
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
      className="h-4 w-4"
    >
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

function ChevronRightIcon(): ReactNode {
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
      className="h-4 w-4"
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

/** The local draft of one member: selection, free text and the skip flag. */
interface MemberDraft {
  readonly choiceIds: readonly string[]
  readonly text: string
  readonly skipped: boolean
}

const EMPTY_DRAFT: MemberDraft = { choiceIds: [], text: '', skipped: false }

const draftOf = (drafts: Readonly<Record<string, MemberDraft>>, id: string): MemberDraft =>
  drafts[id] ?? EMPTY_DRAFT

const hasAnswer = (draft: MemberDraft): boolean =>
  draft.skipped || draft.choiceIds.length > 0 || draft.text.trim() !== ''

/** Selected labels joined ", ", free text appended after a space (R6). */
function answerTextOf(question: Question, answer: QuestionAnswer): string {
  const labels = question.choices
    .filter((choice) => answer.choiceIds.includes(choice.id))
    .map((choice) => choice.label)
  const text = answer.text ?? ''
  if (labels.length === 0) return text
  return text === '' ? labels.join(', ') : `${labels.join(', ')} ${text}`
}

export function QuestionGroupCard({ questions, onAnswerQuestions }: QuestionGroupCardProps): ReactNode {
  const { t } = useTranslation()
  const [drafts, setDrafts] = useState<Record<string, MemberDraft>>({})
  const [submitted, setSubmitted] = useState<boolean>(false)
  const [currentIndex, setCurrentIndex] = useState<number>(0)

  if (questions.length === 0) return null
  const index = Math.min(currentIndex, questions.length - 1)
  const current = questions[index]
  if (current === undefined) return null

  // Replay rule (R6, 〔2026-12-04 补 · card C34〕): the group is settled when
  // EVERY member is answered or view-marked skipped — the skipped close frame
  // makes one-answer-one-skip replays land here too. A member with neither
  // keeps the card collecting.
  const settled = (question: Question): boolean => question.answer !== undefined || question.skipped === true
  const done = submitted || questions.every(settled)
  const multiple = questions.length > 1
  const canSubmit = !done && questions.every((question) => settled(question) || hasAnswer(draftOf(drafts, question.id)))

  const draft = draftOf(drafts, current.id)
  const alreadyAnswered = current.answer !== undefined
  const locked = done || alreadyAnswered || current.skipped === true || draft.skipped

  const setDraft = (questionId: string, next: MemberDraft): void => {
    setDrafts((all) => ({ ...all, [questionId]: next }))
  }
  const toggleChoice = (choiceId: string): void => {
    if (locked) return
    const own = draftOf(drafts, current.id)
    const choiceIds = own.choiceIds.includes(choiceId)
      ? own.choiceIds.filter((id) => id !== choiceId)
      : current.cardinality === 'multiple'
        ? [...own.choiceIds, choiceId]
        : [choiceId]
    setDraft(current.id, { ...own, choiceIds })
  }
  const toggleSkip = (): void => {
    if (done || alreadyAnswered || current.skipped === true) return
    const own = draftOf(drafts, current.id)
    setDraft(current.id, { ...own, skipped: !own.skipped })
  }

  const submit = (): void => {
    if (!canSubmit) return
    // R5: one item per member in ask order; already-settled members stay out
    // (answering a closed question would 409 the whole all-or-nothing batch).
    // C34: a view-marked skipped member is settled too and stays out.
    const items: BatchAnswerItem[] = []
    for (const question of questions) {
      if (question.answer !== undefined || question.skipped === true) continue
      const own = draftOf(drafts, question.id)
      if (own.skipped) {
        items.push({ questionId: question.id, skipped: true })
        continue
      }
      const text = own.text.trim()
      items.push({
        questionId: question.id,
        choiceIds: [...own.choiceIds],
        ...(text !== '' ? { text } : {}),
      })
    }
    setSubmitted(true)
    // R5: a failed batch keeps the card submittable with the drafts intact.
    void Promise.resolve(onAnswerQuestions?.(items)).catch(() => setSubmitted(false))
  }

  if (done) {
    return (
      <section
        data-part="question-group-card"
        data-group-id={current.groupId ?? ''}
        data-answered="true"
        aria-live="polite"
        className={
          // Card V-B (audit 2.1; Cherry AskUserQuestionComposer.tsx:345-352):
          // the ask-user card chrome — 17px radius, 0.5px hairline in
          // --border, 10px inner padding, the translucent 88% --bg ground
          // with backdrop blur, no accent edge, no shadow.
          'mb-[14px] ml-[38px] rounded-[17px] border-[0.5px] border-[color:var(--border)] ' +
          'bg-[color:color-mix(in_srgb,var(--bg)_88%,transparent)] p-2.5 backdrop-blur'
        }
      >
        {/* Card V-F added item (Cherry AskUserQuestionComposer.tsx:362): the
            header rows sit at Cherry's px-1 inside the card's p-2.5 — 14px
            from the card edge. */}
        <div className="flex items-center gap-2 px-1 pt-2.5 font-semibold text-[color:var(--text)]">
          <HelpIcon />
          <span>{t('app.chat.question.title')}</span>
        </div>
        <div data-part="question-group-completed" className="flex flex-col gap-2.5 px-1 pb-3 pt-1.5">
          {questions.map((question) => {
            // A locally submitted member has no server answer yet (frames may
            // still be in flight) — the draft carries what the user gave. A
            // view-marked skipped member (C34 skipped close frame) reads 已跳过.
            const local = draftOf(drafts, question.id)
            const answer =
              question.answer ??
              (hasAnswer(local) && !local.skipped
                ? { choiceIds: [...local.choiceIds], text: local.text.trim() }
                : undefined)
            const skipped = question.skipped === true || answer === undefined
            const text = answer === undefined ? '' : answerTextOf(question, answer)
            return (
              <div
                key={question.id}
                data-part="question-answer-row"
                data-question-id={question.id}
                className="flex flex-col gap-1.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {question.header !== undefined ? (
                    <span data-part="question-header-badge" className={BADGE_CLASS}>
                      {question.header}
                    </span>
                  ) : null}
                  <span data-part="question-text" className="min-w-0 flex-1 text-[length:var(--fs-13)] text-[color:var(--text-2)]">
                    {question.text}
                  </span>
                </div>
                <div
                  data-part="question-answer"
                  data-skipped={skipped ? 'true' : 'false'}
                  className={
                    skipped
                      ? 'flex items-center gap-2 rounded-lg border border-[color:var(--border)] bg-[color:var(--bg-subtle)] p-2'
                      : 'flex items-center gap-2 rounded-lg border border-[color:var(--accent-line)] bg-[color:var(--accent-soft)] p-2'
                  }
                >
                  {skipped ? null : <CheckIcon />}
                  <span
                    className={
                      'text-[length:var(--fs-13)] ' +
                      (skipped ? 'text-[color:var(--text-3)]' : 'text-[color:var(--accent)]')
                    }
                  >
                    {skipped ? t('app.chat.question.group.skipped') : text}
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      </section>
    )
  }

  return (
    <section
      data-part="question-group-card"
      data-group-id={current.groupId ?? ''}
      data-answered="false"
      aria-live="polite"
      className={
        // Card V-B (audit 2.1; Cherry AskUserQuestionComposer.tsx:345-352):
        // the ask-user card chrome — 17px radius, 0.5px hairline in
        // --border, 10px inner padding, the translucent 88% --bg ground
        // with backdrop blur, no accent edge, no shadow.
        'mb-[14px] ml-[38px] rounded-[17px] border-[0.5px] border-[color:var(--border)] ' +
        'bg-[color:color-mix(in_srgb,var(--bg)_88%,transparent)] p-2.5 backdrop-blur'
      }
    >
      {/* Card V-F added item (Cherry AskUserQuestionComposer.tsx:362): the
          header rows sit at Cherry's px-1 inside the card's p-2.5 — 14px
          from the card edge; the body carries no extra horizontal inset so
          the option rows and free-text box stay full-bleed in the padded box
          (Cherry :416/:426/:478-480). */}
      <div className="flex items-center gap-2 px-1 pt-2.5 font-semibold text-[color:var(--text)]">
        <HelpIcon />
        <span>{t('app.chat.question.title')}</span>
      </div>
      <div data-part="question-group-body" className="pt-1.5">
        <div className="flex min-w-0 items-center gap-2 px-1">
          {current.header !== undefined ? (
            <span data-part="question-header-badge" className={BADGE_CLASS}>
              {current.header}
            </span>
          ) : null}
          <span data-part="question-text" className="min-w-0 font-semibold text-[color:var(--text)]">
            {current.text}
          </span>
        </div>
        {current.choices.length > 0 ? (
          <div
            data-part="question-choices"
            role="group"
            aria-label={t('app.chat.question.choices.aria')}
            className="grid gap-1.5 pt-2"
          >
            {current.choices.map((choice, index) => {
              const checked = alreadyAnswered
                ? (current.answer?.choiceIds.includes(choice.id) ?? false)
                : draft.choiceIds.includes(choice.id)
              return (
                <QuestionOptionRow
                  key={choice.id}
                  name={`question-${current.id}`}
                  multiple={current.cardinality === 'multiple'}
                  choiceId={choice.id}
                  index={index}
                  label={choice.label}
                  {...(choice.description === undefined ? {} : { description: choice.description })}
                  checked={checked}
                  disabled={locked}
                  onToggle={() => {
                    toggleChoice(choice.id)
                  }}
                />
              )
            })}
          </div>
        ) : null}
        {current.allowFreeText ? (
          <textarea
            data-part="question-free-text"
            value={alreadyAnswered ? (current.answer?.text ?? '') : draft.text}
            placeholder={t('app.chat.question.freeText.placeholder')}
            aria-label={t('app.chat.question.freeText.label')}
            rows={2}
            disabled={locked}
            onChange={(event) => {
              setDraft(current.id, { ...draftOf(drafts, current.id), text: event.target.value })
            }}
            className={TEXTAREA_CLASS}
          />
        ) : null}
      </div>
      <div
        data-part="question-group-bar"
        className="mb-3 mt-2 flex items-center justify-between border-t border-[color:var(--border)] pt-2.5"
      >
        {multiple ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-part="question-nav-prev"
              aria-label={t('app.chat.question.group.previous')}
              disabled={index === 0}
              className={NAV_BUTTON_CLASS}
              onClick={() => {
                setCurrentIndex(Math.max(0, index - 1))
              }}
            >
              <ChevronLeftIcon />
            </button>
            <span data-part="question-position" className={POSITION_CLASS}>
              {t('app.chat.question.group.position', { current: index + 1, total: questions.length })}
            </span>
            <button
              type="button"
              data-part="question-nav-next"
              aria-label={t('app.chat.question.group.next')}
              disabled={index === questions.length - 1}
              className={NAV_BUTTON_CLASS}
              onClick={() => {
                setCurrentIndex(Math.min(questions.length - 1, index + 1))
              }}
            >
              <ChevronRightIcon />
            </button>
          </div>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-part="question-skip"
            aria-pressed={draft.skipped ? 'true' : 'false'}
            disabled={done || alreadyAnswered || current.skipped === true}
            className={SKIP_CLASS}
            onClick={() => {
              toggleSkip()
            }}
          >
            {t('app.chat.question.group.skip')}
          </button>
          <button
            type="button"
            data-part="question-group-submit"
            disabled={!canSubmit}
            className={BUTTON_PRIMARY}
            onClick={() => {
              submit()
            }}
          >
            {t('app.chat.question.group.submit')}
          </button>
        </div>
      </div>
    </section>
  )
}
