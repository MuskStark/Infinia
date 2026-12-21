// Choice-description fold (specs/web R157, card V-F; specs/tools/builtin.md
// §ask-user 〔2026-12-15 补〕): the `question.asked` frame's choice
// descriptions land verbatim in the view's question record and
// `pendingQuestion` — the client view needs no logic change, this file pins
// that. Split out of reducer.test.ts to keep that file under the 500-line rule.
import { describe, expect, it } from 'vitest'
import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq

const questionAsked = (): Event => ({
  seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
  payload: {
    id: 'q_1', sessionId: SID, turnId: 't_1', text: '用哪种数据库?',
    cardinality: 'single', allowFreeText: false,
    choices: [
      { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
      { id: 'postgres', label: 'PostgreSQL' },
    ],
  },
})

const questionAnswered = (): Event => ({
  seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'question.answered',
  payload: { questionId: 'q_1', answer: { choiceIds: ['postgres'] } },
})

describe('reduce · choice descriptions (card V-F)', () => {
  it('carries choice descriptions from question.asked into the view', () => {
    const view = reduce(initialView, questionAsked())
    expect(view.pendingQuestion?.choices).toEqual([
      { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
      { id: 'postgres', label: 'PostgreSQL' },
    ])
    expect(view.questions.q_1?.choices[0]?.description).toBe('零配置的单文件数据库')
    expect(view.questions.q_1?.choices[1]?.description).toBeUndefined()
  })

  it('answering a described choice is unaffected', () => {
    const asked = reduce(initialView, questionAsked())
    const answered = reduce(asked, questionAnswered())
    expect(answered.questions.q_1?.answer).toEqual({ choiceIds: ['postgres'] })
    expect(answered.pendingQuestion).toBeNull()
    // The description stays on the settled question's choices.
    expect(answered.questions.q_1?.choices[0]?.description).toBe('零配置的单文件数据库')
  })
})
