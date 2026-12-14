import { describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { reduce } from './reducer.js'
import { initialView } from './view.js'

// Card C34 view folds (〔2026-12-04 补〕): the additive `by:"hook"` approval
// provenance (specs/hooks R15) and the skipped-question close frame
// (question.answered gains optional `skipped`, S-15 R42 补注 / E44). Split
// out of reducer.test.ts to keep every file under the 500-line rule.

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_1'
let seq = 0
const next = (): number => ++seq

function questionAsked(questionId: string): Event {
  return {
    seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
    payload: {
      id: questionId, sessionId: SID, turnId: 't_1', text: 'Which plan?', cardinality: 'single', allowFreeText: true,
      choices: [{ id: 'c_1', label: 'A' }, { id: 'c_2', label: 'B' }],
    },
  }
}

describe('card C34 view folds (reducer)', () => {
  it('records the additive by:"hook" provenance of a hook auto-resolution (specs/hooks R15)', () => {
    let view = reduce(initialView, {
      seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.requested',
      payload: { approvalId: 'ap_1', callId: 'call_1', title: 'Run', reason: 'r', options: ['allow-once', 'deny'] },
    })
    view = reduce(view, {
      seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.resolved',
      payload: { approvalId: 'ap_1', decision: 'deny', by: 'hook' },
    })
    expect(view.approvals[0]?.resolution).toEqual({ decision: 'deny', by: 'hook' })
    expect(view.status).toBe('running')
  })

  it('a skipped close frame marks the view question settled without an answer (S-15 E44)', () => {
    let view = reduce(initialView, questionAsked('q_1'))
    view = reduce(view, {
      seq: next(), ts: '2026-12-01T08:00:09.000Z', sessionId: SID, turnId: 't_1', type: 'question.answered',
      payload: { questionId: 'q_1', skipped: true },
    })
    const question = view.questions.q_1
    expect(question?.skipped).toBe(true)
    expect(question?.answer).toBeUndefined()
    expect(question?.answeredAt).toBe('2026-12-01T08:00:09.000Z')
    expect(view.pendingQuestion).toBeNull()
  })
})
