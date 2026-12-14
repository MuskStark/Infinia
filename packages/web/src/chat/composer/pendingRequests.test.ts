// Card U-F §3 acceptance for the slot queue: the oldest pending request
// first, each resolution revealing the next; an ask-user group counts as ONE
// request and stays pending until every member carries an answer or a
// skipped mark; settled entries keep their timeline place but drop out.
// Pure views — no renderer, no reducer needed.
import { describe, expect, it } from 'vitest'
import {
  initialView,
  type PendingApproval,
  type QuestionView,
  type SessionView,
  type TimelineEntry,
} from '@infinia/v2-client'

import { oldestPendingRequestOf, pendingRequestsOf, pendingRequestKeyOf, questionSettledOf } from './pendingRequests.js'

const approvalEntry = (approvalId: string): TimelineEntry => ({ kind: 'approval', approvalId })
const questionEntry = (questionId: string): TimelineEntry => ({ kind: 'question', questionId })

const openApproval = (approvalId: string): PendingApproval => ({
  approvalId,
  callId: `call_${approvalId}`,
  title: 'Run command',
  reason: 'needs approval',
  options: ['allow-once', 'deny'],
})

const openQuestion = (questionId: string, groupId?: string): QuestionView => ({
  questionId,
  text: `问题 ${questionId}`,
  choices: [{ id: `${questionId}_a`, label: '选项甲' }],
  cardinality: 'single',
  allowFreeText: false,
  ...(groupId !== undefined ? { groupId, index: 1, total: 2 } : {}),
})

const viewWith = (parts: {
  approvals?: PendingApproval[]
  questions?: QuestionView[]
  timeline?: TimelineEntry[]
}): SessionView => ({
  ...initialView,
  approvals: parts.approvals ?? [],
  questions: Object.fromEntries((parts.questions ?? []).map((question) => [question.questionId, question])),
  timeline: parts.timeline ?? [],
})

describe('questionSettledOf', () => {
  it('a question with an answer or a skipped mark is settled; an open one is not', () => {
    expect(questionSettledOf(openQuestion('q_1'))).toBe(false)
    expect(questionSettledOf({ ...openQuestion('q_1'), answer: { choiceIds: ['q_1_a'] } })).toBe(true)
    expect(questionSettledOf({ ...openQuestion('q_1'), skipped: true })).toBe(true)
  })
})

describe('pendingRequestsOf', () => {
  it('an empty or fully settled view has no pending requests', () => {
    expect(pendingRequestsOf(initialView)).toEqual([])
    expect(oldestPendingRequestOf(initialView)).toBeNull()
    const settled = viewWith({
      approvals: [{ ...openApproval('a_1'), resolution: { decision: 'allow-once', by: 'user' } }],
      questions: [{ ...openQuestion('q_1'), answer: { choiceIds: ['q_1_a'] } }],
      timeline: [approvalEntry('a_1'), questionEntry('q_1')],
    })
    expect(pendingRequestsOf(settled)).toEqual([])
  })

  it('collects unresolved approvals and unanswered questions in timeline order', () => {
    const view = viewWith({
      approvals: [openApproval('a_1'), openApproval('a_2')],
      questions: [openQuestion('q_1')],
      timeline: [approvalEntry('a_1'), questionEntry('q_1'), approvalEntry('a_2')],
    })
    expect(pendingRequestsOf(view)).toEqual([
      { kind: 'approval', approvalId: 'a_1' },
      { kind: 'question', questionId: 'q_1' },
      { kind: 'approval', approvalId: 'a_2' },
    ])
    expect(oldestPendingRequestOf(view)).toEqual({ kind: 'approval', approvalId: 'a_1' })
  })

  it('drops resolved approvals and answered questions while the rest keep their order', () => {
    const view = viewWith({
      approvals: [{ ...openApproval('a_1'), resolution: { decision: 'deny', by: 'user' } }, openApproval('a_2')],
      questions: [{ ...openQuestion('q_1'), skipped: true }, openQuestion('q_2')],
      timeline: [approvalEntry('a_1'), questionEntry('q_1'), approvalEntry('a_2'), questionEntry('q_2')],
    })
    expect(pendingRequestsOf(view)).toEqual([
      { kind: 'approval', approvalId: 'a_2' },
      { kind: 'question', questionId: 'q_2' },
    ])
    expect(oldestPendingRequestOf(view)).toEqual({ kind: 'approval', approvalId: 'a_2' })
  })

  it('counts an ask-user group as ONE request at its first member, pending until all members settle', () => {
    const q1 = { ...openQuestion('q_1', 'call_g'), index: 1 }
    const q2 = { ...openQuestion('q_2', 'call_g'), index: 2 }
    const group = viewWith({
      questions: [q1, q2],
      timeline: [questionEntry('q_1'), questionEntry('q_2')],
    })
    expect(pendingRequestsOf(group)).toEqual([{ kind: 'question-group', groupId: 'call_g' }])

    // One answered member is not enough.
    const half = viewWith({
      questions: [{ ...q1, answer: { choiceIds: ['q_1_a'] } }, q2],
      timeline: [questionEntry('q_1'), questionEntry('q_2')],
    })
    expect(pendingRequestsOf(half)).toEqual([{ kind: 'question-group', groupId: 'call_g' }])

    // A skipped close frame (C34) settles the group too.
    const done = viewWith({
      questions: [{ ...q1, answer: { choiceIds: ['q_1_a'] } }, { ...q2, skipped: true }],
      timeline: [questionEntry('q_1'), questionEntry('q_2')],
    })
    expect(pendingRequestsOf(done)).toEqual([])
  })

  it('merges approvals and groups into one oldest-first queue', () => {
    const q1 = { ...openQuestion('q_1', 'call_g'), index: 1 }
    const q2 = { ...openQuestion('q_2', 'call_g'), index: 2 }
    const view = viewWith({
      approvals: [openApproval('a_1'), openApproval('a_2')],
      questions: [q1, q2],
      timeline: [approvalEntry('a_1'), questionEntry('q_1'), questionEntry('q_2'), approvalEntry('a_2')],
    })
    expect(oldestPendingRequestOf(view)).toEqual({ kind: 'approval', approvalId: 'a_1' })
    const afterFirst = viewWith({
      approvals: [{ ...openApproval('a_1'), resolution: { decision: 'allow-once', by: 'user' } }, openApproval('a_2')],
      questions: [q1, q2],
      timeline: [approvalEntry('a_1'), questionEntry('q_1'), questionEntry('q_2'), approvalEntry('a_2')],
    })
    expect(oldestPendingRequestOf(afterFirst)).toEqual({ kind: 'question-group', groupId: 'call_g' })
  })
})

describe('pendingRequestKeyOf', () => {
  it('keys each kind by its view id', () => {
    expect(pendingRequestKeyOf({ kind: 'approval', approvalId: 'a_1' })).toBe('approval:a_1')
    expect(pendingRequestKeyOf({ kind: 'question', questionId: 'q_1' })).toBe('question:q_1')
    expect(pendingRequestKeyOf({ kind: 'question-group', groupId: 'call_g' })).toBe('question-group:call_g')
  })
})
