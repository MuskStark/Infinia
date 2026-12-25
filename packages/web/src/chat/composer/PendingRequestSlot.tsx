/*
 * The composer slot's pending-request card (card U-F; Cherry Studio composer
 * overrides — components/composer/variants/PermissionRequestComposer.tsx:668-675
 * + AskUserQuestionComposer.tsx, AGPL-3.0 read-only reference, measurements
 * and structure only): while a request is pending this card replaces the
 * composer box. The SAME ApprovalCard / QuestionCard components the
 * transcript renders mount here, wrapped in the composer card frame (20px
 * radius, 0.5px border, --shadow-sm) with Cherry's variant padding
 * `px-4.5 pt-0 pb-4.5` (18px sides and bottom, no top). The transcript
 * margins the cards carry (the ml-38 avatar-column alignment, the 14px
 * sibling gap) are neutralized — the slot owns the frame now.
 *
 * Keyboard, as Cherry's useHotkeys on the variant root but bound to THIS
 * container (a tabIndex={-1} wrapper that receives focus when the card
 * appears), never on window: with an approval in the slot, Enter = the
 * primary allow-once and Escape = deny — the very key hints the U-D buttons
 * show; with a question card, Escape does nothing (a question never denies)
 * and Ctrl/⌘+Enter submits once every question has an answer. When focus
 * sits inside an interactive element of the card, that element handles the
 * key (Cherry's isHandledElsewhere) and IME composition keys are left
 * alone. The cards keep their own draft state, so the hotkeys press the
 * real buttons: a disabled primary (nothing selected yet, a decision or a
 * batch already in flight) is a natural no-op.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import type { ApprovalOption, SessionView } from '@infinia/v2-client'
import type { BatchAnswerItem, QuestionAnswer } from '@infinia/v2-protocol'

import { ApprovalCard } from '../cards/ApprovalCard.js'
import { QuestionCard } from '../cards/QuestionCard.js'
import { QuestionGroupCard } from '../cards/QuestionGroupCard.js'
import { approvalCardDataOf } from '../cards/approvalData.js'
import { groupMembersOf, questionOf } from '../messages/frameData.js'
import { pendingRequestKeyOf, type PendingRequest } from './pendingRequests.js'

export interface PendingRequestSlotProps {
  /** The folded session state; the queue was already picked from it. */
  view: SessionView
  /** The routed session id, or `null` on the new-session page. */
  sessionId: string | null
  /** The pending request this slot renders (the oldest of the queue). */
  pending: PendingRequest
  /** Approval decision; the shell owns POST /approvals/:id. */
  onResolveApproval?: ((approvalId: string, decision: ApprovalOption) => void) | undefined
  /** Question answer; the shell owns POST /questions/:id. */
  onAnswerQuestion?: ((questionId: string, answer: QuestionAnswer) => Promise<unknown> | void) | undefined
  /** specs/web/SPEC.md R5: one ask-user group submits in ONE batch call. */
  onAnswerQuestions?: ((answers: readonly BatchAnswerItem[]) => Promise<unknown> | void) | undefined
}

/** Cherry's isHandledElsewhere: an interactive element of the card owns the key. */
const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [tabindex]:not([tabindex="-1"])'

/** The composer card frame plus Cherry's variant paddings (card U-F §1). */
const SLOT_CLASS =
  'pointer-events-auto w-full rounded-[20px] border-[0.5px] border-[color:var(--border)] ' +
  'bg-[color:var(--bg)] px-4.5 pt-0 pb-4.5 shadow-[var(--shadow-sm)] outline-none ' +
  // The slot neutralizes the cards' TRANSCRIPT placement margins (the ml-38
  // avatar-column alignment and the 14px sibling gap) so the variant owns the
  // layout; the cards' own SOFT frame (R157's 17px radius + 0.5px hairline)
  // must survive — Cherry's variant shows the inner card frame inside the
  // composer frame. V-V real-render fix: this wrapper used to strip
  // `[&>section]:rounded-none [&>section]:border-0`, which (a two-part
  // selector wins the tie against a single utility class) erased the V-B
  // card frame in the pending slot — the primary form showed the card
  // square-cornered and borderless in both themes.
  '[&>section]:ml-0 [&>section]:mb-0 [&>section]:shadow-none'

/** Press the card's real button (the primary gate lives in its disabled state). */
function pressButton(root: HTMLElement | null, selector: string): void {
  const button = root?.querySelector<HTMLButtonElement>(selector)
  if (button === null || button === undefined || button.disabled) return
  button.click()
}

export function PendingRequestSlot({
  view,
  sessionId,
  pending,
  onResolveApproval,
  onAnswerQuestion,
  onAnswerQuestions,
}: PendingRequestSlotProps): ReactNode {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const pendingKey = pendingRequestKeyOf(pending)

  // The wrapper takes focus when the card appears — also when the next
  // queued request replaces a resolved one — so the keys below work without
  // a click first (Cherry's override composers mount focused this way).
  useEffect(() => {
    rootRef.current?.focus()
  }, [pendingKey])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    const target = event.target
    if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) return
    if (pending.kind === 'approval') {
      if (event.key === 'Enter') {
        event.preventDefault()
        pressButton(rootRef.current, '[data-decision="allow-once"]')
      } else if (event.key === 'Escape') {
        event.preventDefault()
        pressButton(rootRef.current, '[data-decision="deny"]')
      }
      return
    }
    // Question card: Escape stays untouched (do not submit); Ctrl/⌘+Enter
    // submits — the submit button is enabled exactly when every question has
    // an answer, and stays disabled (or absent, done view) otherwise.
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      pressButton(rootRef.current, '[data-part="question-submit"], [data-part="question-group-submit"]')
    }
  }

  const sessionKey = sessionId ?? ''
  let card: ReactNode
  if (pending.kind === 'approval') {
    const approval = approvalCardDataOf(view, pending.approvalId)
    card =
      approval === undefined ? null : (
        <ApprovalCard
          key={pendingKey}
          approval={approval}
          onResolve={(decision) => {
            onResolveApproval?.(pending.approvalId, decision)
          }}
        />
      )
  } else if (pending.kind === 'question-group') {
    card = (
      <QuestionGroupCard
        key={pendingKey}
        questions={groupMembersOf(view, sessionKey, pending.groupId)}
        onAnswerQuestions={onAnswerQuestions}
      />
    )
  } else {
    const question = view.questions[pending.questionId]
    card =
      question === undefined ? null : (
        <QuestionCard
          key={pendingKey}
          question={questionOf(question, sessionKey)}
          onAnswer={(answer) => {
            onAnswerQuestion?.(pending.questionId, answer)
          }}
        />
      )
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-part="pending-request-slot"
      data-request={pending.kind}
      data-request-key={pendingKey}
      onKeyDown={onKeyDown}
      className={SLOT_CLASS}
    >
      {card}
    </div>
  )
}
