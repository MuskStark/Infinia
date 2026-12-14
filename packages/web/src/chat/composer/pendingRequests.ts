/*
 * The composer slot's pending-request queue (card U-F; Cherry Studio composer
 * overrides — components/composer/variants/PermissionRequestComposer.tsx +
 * AskUserQuestionComposer.tsx, AGPL-3.0 read-only reference, structure only):
 * while a session carries an unresolved approval or an unanswered question,
 * that card replaces the composer box — ONE at a time, the oldest pending
 * request first, each resolution revealing the next (Cherry's composer slot
 * is overridden while a request is pending).
 *
 * Pure over the SessionView: no React, unit-testable without a renderer.
 * An ask-user group (shared `groupId`) counts as ONE request — the group
 * card submits every member in one batch call — and stays pending until
 * every member carries an answer or a skipped mark.
 */
import type { SessionView } from '@infinia/v2-client'
import type { QuestionAnswer } from '@infinia/v2-protocol'

import { groupMembersOf } from '../messages/frameData.js'

/** One pending request of the slot queue, identified by view id. */
export type PendingRequest =
  | { kind: 'approval'; approvalId: string }
  | { kind: 'question'; questionId: string }
  | { kind: 'question-group'; groupId: string }

/**
 * A question member is open until it carries an answer or a skipped mark.
 * Structural on purpose: the view's QuestionView and the protocol Question
 * the group card works with both fit.
 */
export function questionSettledOf(question: {
  answer?: QuestionAnswer | undefined
  skipped?: boolean | undefined
}): boolean {
  return question.answer !== undefined || question.skipped === true
}

/** Stable identity of a pending request (focus effect, card remount key). */
export function pendingRequestKeyOf(request: PendingRequest): string {
  switch (request.kind) {
    case 'approval':
      return `approval:${request.approvalId}`
    case 'question':
      return `question:${request.questionId}`
    case 'question-group':
      return `question-group:${request.groupId}`
  }
}

/**
 * Every pending request in first-appearance order: one walk over the
 * timeline — approvals without a resolution, single questions without an
 * answer or skipped mark, and ask-user groups (judged at the first member's
 * row, specs/web/SPEC.md R2) with at least one open member. Resolved and
 * answered entries keep their timeline place but drop out of the queue.
 */
export function pendingRequestsOf(view: SessionView): PendingRequest[] {
  const pending: PendingRequest[] = []
  const seenGroups = new Set<string>()
  for (const entry of view.timeline) {
    if (entry.kind === 'approval') {
      const approval = view.approvals.find((candidate) => candidate.approvalId === entry.approvalId)
      if (approval !== undefined && approval.resolution === undefined) {
        pending.push({ kind: 'approval', approvalId: entry.approvalId })
      }
      continue
    }
    if (entry.kind !== 'question') continue
    const question = view.questions[entry.questionId]
    if (question === undefined) continue
    if (question.groupId !== undefined) {
      // One group = one request: judge it once, at its first member's row.
      if (seenGroups.has(question.groupId)) continue
      seenGroups.add(question.groupId)
      const members = groupMembersOf(view, '', question.groupId)
      if (members.some((member) => !questionSettledOf(member))) {
        pending.push({ kind: 'question-group', groupId: question.groupId })
      }
      continue
    }
    if (!questionSettledOf(question)) pending.push({ kind: 'question', questionId: entry.questionId })
  }
  return pending
}

/** The oldest pending request — the one the slot shows (card U-F §3). */
export function oldestPendingRequestOf(view: SessionView): PendingRequest | null {
  return pendingRequestsOf(view)[0] ?? null
}
