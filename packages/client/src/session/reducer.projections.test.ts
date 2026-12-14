// Fold projections split out of reducer.test.ts to keep both files under the
// 500-line limit: the `file.changed` accumulation table (S-04 R8/E15) and the
// question folding, including terminal-turn cleanup of `pendingQuestion`.
import { describe, expect, it } from 'vitest'

import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq

function fileChanged(
  path: string,
  kind: 'added' | 'modified' | 'removed',
  additions: number,
  deletions: number,
): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'file.changed', payload: { path, kind, additions, deletions } }
}
function turnStarted(turnId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.started', payload: { turnId } }
}
function turnCompleted(turnId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.completed', payload: { turnId, usage: { inputTokens: 1, outputTokens: 1 } } }
}
function turnFailed(turnId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.failed', payload: { turnId, error: { code: 'UPSTREAM_X', message: 'boom' } } }
}
function turnCancelled(turnId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.cancelled', payload: { turnId } }
}
function questionAsked(questionId: string): Event {
  return {
    seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
    payload: { id: questionId, sessionId: SID, turnId: 't_1', text: 'Which plan?', cardinality: 'single', allowFreeText: true, choices: [{ id: 'c_1', label: 'A' }, { id: 'c_2', label: 'B' }] },
  }
}
function questionAnswered(questionId: string, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'question.answered', payload: { questionId, answer: { choiceIds: ['c_2'], text: 'B then' } } }
}

describe('reduce — file changes (S-04 R8/E15)', () => {
  it('accumulates additions/deletions per path, latest status winning', () => {
    let view = reduce(initialView, fileChanged('a/b.ts', 'added', 4, 1))
    view = reduce(view, fileChanged('c/d.ts', 'modified', 1, 0))
    view = reduce(view, fileChanged('a/b.ts', 'modified', 12, 3))
    expect(view.fileChanges).toEqual([
      { path: 'a/b.ts', status: 'modified', additions: 16, deletions: 4 },
      { path: 'c/d.ts', status: 'modified', additions: 1, deletions: 0 },
    ])
  })

  it('a repeated same-kind event still accumulates its line delta', () => {
    let view = reduce(initialView, fileChanged('a.ts', 'modified', 2, 1))
    view = reduce(view, fileChanged('a.ts', 'modified', 2, 1))
    expect(view.fileChanges).toEqual([{ path: 'a.ts', status: 'modified', additions: 4, deletions: 2 }])
  })

  it('kind:"removed" zeroes the path and later events accumulate afresh (E15)', () => {
    let view = reduce(initialView, fileChanged('src/a.ts', 'modified', 12, 3))
    view = reduce(view, fileChanged('src/a.ts', 'modified', 1, 0))
    expect(view.fileChanges).toEqual([{ path: 'src/a.ts', status: 'modified', additions: 13, deletions: 3 }])
    view = reduce(view, fileChanged('src/a.ts', 'removed', 0, 0))
    expect(view.fileChanges).toEqual([{ path: 'src/a.ts', status: 'removed', additions: 0, deletions: 0 }])
    view = reduce(view, fileChanged('src/a.ts', 'added', 5, 2))
    expect(view.fileChanges).toEqual([{ path: 'src/a.ts', status: 'added', additions: 5, deletions: 2 }])
  })
})

describe('reduce — questions', () => {
  it('question.asked stores the question and makes it pending', () => {
    const view = reduce(initialView, questionAsked('q_1'))
    expect(view.questions['q_1']).toEqual({
      questionId: 'q_1',
      text: 'Which plan?',
      choices: [{ id: 'c_1', label: 'A' }, { id: 'c_2', label: 'B' }],
      cardinality: 'single',
      allowFreeText: true,
    })
    expect(view.pendingQuestion).toBe(view.questions['q_1'])
    expect(view.timeline).toEqual([{ kind: 'question', questionId: 'q_1' }])
  })

  it('question.answered fills answer and answeredAt and clears pendingQuestion', () => {
    let view = reduce(initialView, questionAsked('q_1'))
    view = reduce(view, questionAnswered('q_1', '2026-12-01T08:00:05.000Z'))
    expect(view.questions['q_1']).toMatchObject({
      answer: { choiceIds: ['c_2'], text: 'B then' },
      answeredAt: '2026-12-01T08:00:05.000Z',
    })
    expect(view.pendingQuestion).toBe(null)
  })

  it('an answer to an older question keeps a newer one pending', () => {
    let view = reduce(initialView, questionAsked('q_1'))
    view = reduce(view, questionAsked('q_2'))
    view = reduce(view, questionAnswered('q_1'))
    expect(view.pendingQuestion?.questionId).toBe('q_2')
  })

  it('each terminal turn event clears an unanswered pendingQuestion', () => {
    const asked = reduce(initialView, questionAsked('q_1'))
    expect(asked.pendingQuestion).not.toBe(null)
    const completed = reduce(reduce(asked, turnStarted('t_9')), turnCompleted('t_9'))
    expect(completed.pendingQuestion).toBe(null)
    const failed = reduce(reduce(asked, turnStarted('t_9')), turnFailed('t_9'))
    expect(failed.pendingQuestion).toBe(null)
    const cancelled = reduce(reduce(asked, turnStarted('t_9')), turnCancelled('t_9'))
    expect(cancelled.pendingQuestion).toBe(null)
    expect(cancelled.status).toBe('idle')
  })
})
