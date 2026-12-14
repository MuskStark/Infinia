import type { AnswerQuestionBody, BatchAnswerItem, Question } from '@infinia/v2-protocol'

import { CodedError, T0 } from './session-test-errors.js'

/**
 * Question fakes behind the `SessionRoutesDeps` seam (S-15 examples E15/E28,
 * R15; split out of session-test-support 〔2026-12-04 补〕, card C22). The fake
 * raises the same coded errors the real agent-side question broker throws, so
 * the route-level contract tests stay valid against the live implementation.
 */

/** Question fixture: three choices, single cardinality, free text allowed. */
export function questionFixture(id: string, overrides?: Partial<Question>): Question {
  return {
    id,
    sessionId: 's_1',
    turnId: 't_1',
    text: 'Which approach?',
    choices: [
      { id: 'c_1', label: 'First' },
      { id: 'c_2', label: 'Second' },
      { id: 'c_3', label: 'Third' },
    ],
    cardinality: 'single',
    allowFreeText: true,
    ...(overrides ?? {}),
  }
}

/** Question seam fake enforcing R15 (`INVALID_ANSWER`/`QUESTION_CONFLICT`). */
export class FakeQuestions {
  private readonly records = new Map<string, Question>()
  /** R42: the raw bodies of every batch submission, for route assertions. */
  readonly batchCalls: BatchAnswerItem[][] = []

  constructor(initial: Question[]) {
    for (const record of initial) this.records.set(record.id, record)
  }

  async get(questionId: string): Promise<Question> {
    const question = this.records.get(questionId)
    if (question === undefined) throw new CodedError('QUESTION_NOT_FOUND', `no question '${questionId}'`)
    return question
  }

  async answer(questionId: string, answer: AnswerQuestionBody): Promise<Question> {
    const question = await this.get(questionId)
    if (question.answer !== undefined) {
      throw new CodedError('QUESTION_CONFLICT', `question '${questionId}' is already answered`)
    }
    this.checkAnswer(question, answer.choiceIds, answer.text)
    const answered: Question = {
      ...question,
      answer: {
        choiceIds: answer.choiceIds ?? [],
        ...(answer.text === undefined ? {} : { text: answer.text }),
      },
      answeredAt: T0,
    }
    this.records.set(questionId, answered)
    return answered
  }

  /**
   * R42 batch submission (S-15 R42, builtin.md §ask-user 〔2026-12-04 补〕):
   * validates every item BEFORE settling anything (all-or-nothing), then
   * answers the answered items and closes the skipped ones without an answer.
   * Returns one Question per item, aligned with the request order.
   */
  async answerBatch(items: readonly BatchAnswerItem[]): Promise<Question[]> {
    this.batchCalls.push([...items])
    const planned: { item: BatchAnswerItem; question: Question; answered: Question | null }[] = []
    for (const item of items) {
      const question = await this.get(item.questionId)
      if (question.answer !== undefined) {
        throw new CodedError('QUESTION_CONFLICT', `question '${item.questionId}' is already answered`)
      }
      if (item.skipped === true) {
        planned.push({ item, question, answered: null })
        continue
      }
      this.checkAnswer(question, item.choiceIds, item.text)
      planned.push({
        item,
        question,
        answered: {
          ...question,
          answer: {
            choiceIds: item.choiceIds ?? [],
            ...(item.text === undefined ? {} : { text: item.text }),
          },
          answeredAt: T0,
        },
      })
    }
    return planned.map(({ item, question, answered }) => {
      if (answered !== null) {
        this.records.set(item.questionId, answered)
        return answered
      }
      // Skipped: closed without an answer — a later POST conflicts (R37).
      const closed: Question = { ...question }
      this.records.set(item.questionId, closed)
      return closed
    })
  }

  /** R15 answer validation shared by the single and batch paths. */
  private checkAnswer(question: Question, choiceIds: readonly string[] | undefined, text: string | undefined): void {
    if (choiceIds !== undefined) {
      const known = question.choices.map((choice) => choice.id)
      const unknown = choiceIds.find((choiceId) => !known.includes(choiceId))
      if (unknown !== undefined) {
        throw new CodedError('INVALID_ANSWER', `choice '${unknown}' is not an option`, { path: 'choiceIds' })
      }
      if (question.cardinality === 'single' && choiceIds.length > 1) {
        throw new CodedError('INVALID_ANSWER', `question '${question.id}' accepts a single choice`, {
          path: 'choiceIds',
        })
      }
    }
    if (text !== undefined && !question.allowFreeText) {
      throw new CodedError('INVALID_ANSWER', `question '${question.id}' does not allow free text`, { path: 'text' })
    }
  }
}
