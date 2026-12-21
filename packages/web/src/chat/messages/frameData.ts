// Pure helpers of the transcript renderer (cards F2.3/F2.8/F2.9; card U9
// split them out of MessageList.tsx to keep the file under the 500-line
// rule). No React: every function is pure over the SessionView, so they are
// unit-testable without a renderer.
import { partIdOf, type MessagePart, type QuestionView, type SessionView } from '@infinia/v2-client'
import type { Question } from '@infinia/v2-protocol'

import type { ActivityCall } from '../activity/types.js'
import { messageTotalMs } from './grouping.js'
import type { AssistantTurnGroup, Row } from './turnGroups.js'

/** Settled state of a frame's turn, computed from its content parts. */
export interface TurnState {
  outcome: 'streaming' | 'completed' | 'stopped'
  activePart: 'text' | 'reasoning' | null
}

/**
 * A part of the group that exists but is not done is open. While the turn
 * is live the group streams; `awaiting-approval` still counts as live —
 * the turn is paused by the approval card (F2.8), not finished. If the
 * turn has ended with parts still open (cancelled / failed) the group
 * counts as stopped. Missing parts never count as open, so a text-only
 * message settles as completed.
 */
export function stateOf(parts: readonly MessagePart[], live: boolean): TurnState {
  const reasoningOpen = parts.some((part) => part.part === 'reasoning' && !part.done)
  const textOpen = parts.some((part) => part.part === 'text' && !part.done)
  const activePart = reasoningOpen ? 'reasoning' : textOpen ? 'text' : null
  if (activePart === null) return { outcome: 'completed', activePart: null }
  return live ? { outcome: 'streaming', activePart } : { outcome: 'stopped', activePart }
}

/** The ledger row for a timeline activity entry: step plus its approval. */
export function callOf(view: SessionView, callId: string): ActivityCall | null {
  const step = view.activity.find((candidate) => candidate.callId === callId)
  if (step === undefined) return null
  const approval = view.approvals.find((candidate) => candidate.callId === callId)
  return approval === undefined ? { step } : { step, approval }
}

/** Parts by their stable id, in view order. */
export function partsByIdOf(view: SessionView): Map<string, MessagePart> {
  const byId = new Map<string, MessagePart>()
  for (const part of view.parts) byId.set(partIdOf(part), part)
  return byId
}

/**
 * The protocol Question resource behind a folded QuestionView. The view
 * tracks only the question/answer fields the card renders; the owning
 * session arrives as a prop and the turn is not tracked, so `turnId` is
 * left empty.
 */
export function questionOf(question: QuestionView, sessionId: string): Question {
  return {
    id: question.questionId,
    sessionId,
    turnId: '',
    text: question.text,
    choices: question.choices.map((choice) => ({ ...choice })),
    cardinality: question.cardinality,
    allowFreeText: question.allowFreeText,
    ...(question.answer !== undefined ? { answer: question.answer } : {}),
    ...(question.answeredAt !== undefined ? { answeredAt: question.answeredAt } : {}),
    ...(question.header !== undefined ? { header: question.header } : {}),
    ...(question.groupId !== undefined ? { groupId: question.groupId } : {}),
    ...(question.index !== undefined ? { index: question.index } : {}),
    ...(question.total !== undefined ? { total: question.total } : {}),
    // C34: the skipped close frame marks the member settled without an answer.
    ...(question.skipped === true ? { skipped: true } : {}),
  }
}

/**
 * Every Question of one ask-user group (same `groupId`), in ask order:
 * timeline order first (frames arrive consecutively), then a stable sort by
 * the 1-based `index` when members carry it (specs/web/SPEC.md R2). The
 * group card grows as member frames arrive; sorting keeps position stable.
 */
export function groupMembersOf(view: SessionView, sessionId: string, groupId: string): Question[] {
  const members: Question[] = []
  for (const entry of view.timeline) {
    if (entry.kind !== 'question') continue
    const question = view.questions[entry.questionId]
    if (question === undefined || question.groupId !== groupId) continue
    members.push(questionOf(question, sessionId))
  }
  const fallback = members.length + 1
  return members.sort((a, b) => (a.index ?? fallback) - (b.index ?? fallback))
}

/** The copyable text of a frame: its text parts, blanks between messages. */
export function frameTextOf(parts: readonly MessagePart[]): string {
  return parts
    .filter((part) => part.part === 'text' && part.text !== '')
    .map((part) => part.text)
    .join('\n\n')
}

/** The turn id of the last user message in the timeline (F2.13 edit anchor). */
export function lastUserTurnIdOf(view: SessionView): string | null {
  let last: string | null = null
  for (const entry of view.timeline) {
    if (entry.kind === 'user-message') last = entry.turnId
  }
  return last
}

/** One merged content segment row of a turn group. */
export type SegmentRow = Extract<Row, { kind: 'segment' }>

/** Everything the frame renderer needs about the frame the rows live in. */
export interface FrameState {
  turn: TurnState
  /** The settled duration: the parts' totals, else the view's turn duration. */
  durationMs: number | undefined
  /** Live + an unsettled question of the group parks the turn on the user. */
  awaitingAnswer: boolean
  /** The frame's last content segment (carries the streaming flag). */
  lastSegmentRow: SegmentRow | null
  /** Every content part of the frame, in arrival order. */
  segmentParts: MessagePart[]
}

/**
 * Card W-B (moved from MessageList.tsx to keep it under the 500-line rule):
 * the turn-wide state of one assistant frame — the parts of every content
 * segment decide streaming vs settled, the settled duration sums the whole
 * group's parts (`messageTotalMs` semantics — the parts run back-to-back),
 * and a live turn parked on an unresolved question of this group reads
 * 等待你的回答 in the meta line (it wins over streaming, loses to an
 * unresolved approval — R95; `awaitingApproval` arrives precomputed).
 */
export function frameStateOf(
  group: AssistantTurnGroup,
  view: SessionView,
  live: boolean,
  awaitingApproval: boolean,
  partsById: Map<string, MessagePart>,
): FrameState {
  const segmentParts: MessagePart[] = []
  for (const row of group.rows) {
    if (row.kind !== 'segment') continue
    for (const partId of row.partIds) {
      const part = partsById.get(partId)
      if (part !== undefined) segmentParts.push(part)
    }
  }
  let lastSegmentRow: SegmentRow | null = null
  for (let index = group.rows.length - 1; index >= 0; index -= 1) {
    const row = group.rows[index]
    if (row !== undefined && row.kind === 'segment') {
      lastSegmentRow = row
      break
    }
  }
  const awaitingAnswer =
    live &&
    group.rows.some((row) => {
      if (row.kind !== 'question') return false
      const question = view.questions[row.questionId]
      return question !== undefined && question.answer === undefined && question.skipped !== true
    })
  const turn: TurnState = stateOf(segmentParts, live)
  // A turn that died before any part opened still carries its wall-clock
  // duration in the view's `turnDurations` (R98's empty failed frame).
  const durationMs = messageTotalMs(segmentParts) ?? view.turnDurations[group.turnId]
  return { turn, durationMs, awaitingAnswer, lastSegmentRow, segmentParts }
}
