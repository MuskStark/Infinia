import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { registerApprovalRoutes } from './approvals.js'
import { T0, TOKEN, buildTestApp, call, makeDeps, questionFixture } from './session-test-support.js'
import type { TestDeps } from './session-test-support.js'

/** S-15 examples for approvals and questions: E12–E15, E28, R12/R13/R15. */
function appWithDeps(): TestDeps & { app: FastifyInstance } {
  const test = makeDeps()
  const app = buildTestApp((instance) => {
    registerApprovalRoutes(instance, test.deps)
  })
  return { ...test, app }
}

describe('POST /api/v1/approvals/:id (S-15 E12–E14, R12/R13)', () => {
  it('resolves with allow-always and returns the resolved resource (E12)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', { decision: 'allow-always' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      id: 'a_1',
      sessionId: 's_1',
      turnId: 't_1',
      callId: 'c_1',
      title: 'Run command',
      reason: 'the synchronous decision asked',
      options: ['allow-once', 'allow-always', 'deny'],
      decision: 'allow-always',
      by: 'user',
      resolvedAt: T0,
    })
  })

  it('rejects a decision outside the enum with 400 INVALID_DECISION (E13/R12)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', { decision: 'allow' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_DECISION')
    expect(res.json().error.details).toEqual({ path: 'decision' })
  })

  it('refuses client-sent timeout/cancel resolutions with 400 INVALID_DECISION (R13)', async () => {
    const test = appWithDeps()
    for (const decision of ['timeout', 'cancel']) {
      const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', { decision })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_DECISION')
    }
  })

  it('rejects a second resolution with 409 APPROVAL_CONFLICT (E14)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_2', { decision: 'deny' })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('APPROVAL_CONFLICT')
  })

  it('answers 404 APPROVAL_NOT_FOUND for an unknown approval (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_missing', { decision: 'deny' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('APPROVAL_NOT_FOUND')
  })

  it('enforces the single-JSON-object body rule (R6)', async () => {
    const test = appWithDeps()
    const unknownField = await call(test.app, 'POST', '/api/v1/approvals/a_1', { decision: 'deny', extra: 1 })
    expect(unknownField.statusCode).toBe(400)
    expect(unknownField.json().error.code).toBe('INVALID_BODY')
    expect(unknownField.json().error.details).toEqual({ path: 'extra' })
    const notAnObject = await test.app.inject({
      method: 'POST',
      url: '/api/v1/approvals/a_1',
      payload: JSON.stringify('deny'),
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    })
    expect(notAnObject.statusCode).toBe(400)
    expect(notAnObject.json().error.code).toBe('INVALID_BODY')
    const missingDecision = await call(test.app, 'POST', '/api/v1/approvals/a_1', {})
    expect(missingDecision.statusCode).toBe(400)
    expect(missingDecision.json().error.code).toBe('INVALID_DECISION')
  })

  it('passes the elicitation form through to the session seam (R12a)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', {
      decision: 'allow-once',
      form: { name: 'octocat', stars: 3, verified: true },
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ decision: 'allow-once', by: 'user' })
    expect(test.approvals.resolvedCalls[0]).toEqual({
      approvalId: 'a_1',
      decision: 'allow-once',
      form: { name: 'octocat', stars: 3, verified: true },
    })
  })

  it('rejects a form value outside the scalar union with 400 INVALID_BODY (R12a)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', {
      decision: 'allow-once',
      form: { nested: { deep: 1 } },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
    expect(test.approvals.resolvedCalls).toHaveLength(0)
  })

  it('resolves without form when the body omits it (R12a: 只增不改)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/approvals/a_1', { decision: 'deny' })
    expect(res.statusCode).toBe(200)
    expect(test.approvals.resolvedCalls[0]).toEqual({
      approvalId: 'a_1',
      decision: 'deny',
      form: undefined,
    })
  })
})

describe('GET /api/v1/questions/:id (S-15 R14)', () => {
  it('returns the Question resource', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/questions/q_1')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual(questionFixture('q_1'))
  })

  it('answers 404 QUESTION_NOT_FOUND for an unknown question (R7)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/questions/q_missing')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('QUESTION_NOT_FOUND')
  })
})

describe('POST /api/v1/questions/:id (S-15 E15/E28, R15)', () => {
  it('answers a single-choice question and returns answer + answeredAt (E28)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1'] })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { answer: { choiceIds: string[] }; answeredAt: string | undefined }
    expect(body.answer).toEqual({ choiceIds: ['c_1'] })
    expect(body.answeredAt).toBe(T0)
  })

  it('rejects two choices on a single-choice question with 400 INVALID_ANSWER (E15)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1', 'c_2'] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ANSWER')
    expect(res.json().error.details).toEqual({ path: 'choiceIds' })
  })

  it('rejects an unknown choice id with 400 INVALID_ANSWER (R15)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_9'] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ANSWER')
    expect(res.json().error.details).toEqual({ path: 'choiceIds' })
  })

  it('rejects free text on a question that forbids it with 400 INVALID_ANSWER (R15)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_2', { text: '就这样' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ANSWER')
    expect(res.json().error.details).toEqual({ path: 'text' })
  })

  it('accepts a free-text answer when allowed (R15)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', { text: '就这样' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { answer: { text?: string; choiceIds: string[] } }).answer).toEqual({
      choiceIds: [],
      text: '就这样',
    })
  })

  it('rejects an empty answer with 400 INVALID_BODY (R15: 至少一项)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', {})
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })

  it('rejects a malformed body with 400 INVALID_BODY (R6)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: 'c_1' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  })

  it('rejects a second answer with 409 QUESTION_CONFLICT (R15)', async () => {
    const test = appWithDeps()
    const first = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1'] })
    expect(first.statusCode).toBe(200)
    const second = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_2'] })
    expect(second.statusCode).toBe(409)
    expect(second.json().error.code).toBe('QUESTION_CONFLICT')
  })
})

// S-15 R42〔2026-12-04 补〕: the batch answers endpoint — one call submits a
// whole ask-user question card (answer + skip items), aligned {questions}
// response, all-or-nothing validation, INVALID_BODY shape rules. The facet
// fallback (no `answerBatch` wired) answers answered items sequentially and
// echoes skipped ones via `get`.
describe('POST /api/v1/questions/batch (S-15 R42/E38/E39)', () => {
  it('submits a card: answered item settles, skipped item closes without an answer (E38)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', skipped: true }],
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { questions: { id: string; answer?: unknown; answeredAt?: string }[] }
    expect(body.questions).toHaveLength(2)
    expect(body.questions[0]).toMatchObject({ id: 'q_1', answer: { choiceIds: ['c_1'] }, answeredAt: T0 })
    expect(body.questions[1]).toMatchObject({ id: 'q_2' })
    expect(body.questions[1]?.answer).toBeUndefined()
    expect(test.questions.batchCalls[0]).toEqual([
      { questionId: 'q_1', choiceIds: ['c_1'] },
      { questionId: 'q_2', skipped: true },
    ])
  })

  it('rejects a malformed body with 400 INVALID_BODY (R6/R42)', async () => {
    const test = appWithDeps()
    const empty = await call(test.app, 'POST', '/api/v1/questions/batch', { answers: [] })
    expect(empty.statusCode).toBe(400)
    expect(empty.json().error.code).toBe('INVALID_BODY')
    const skippedWithAnswer = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', skipped: true, choiceIds: ['c_1'] }],
    })
    expect(skippedWithAnswer.statusCode).toBe(400)
    expect(skippedWithAnswer.json().error.code).toBe('INVALID_BODY')
    const neitherField = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1' }],
    })
    expect(neitherField.statusCode).toBe(400)
    expect(neitherField.json().error.code).toBe('INVALID_BODY')
    const missingKey = await call(test.app, 'POST', '/api/v1/questions/batch', {})
    expect(missingKey.statusCode).toBe(400)
    expect(missingKey.json().error.code).toBe('INVALID_BODY')
    expect(test.questions.batchCalls).toHaveLength(0)
  })

  it('is all-or-nothing: one unknown id fails 404 and nothing is applied (E39/R42)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_missing', skipped: true }],
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('QUESTION_NOT_FOUND')
    const late = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1'] })
    expect(late.statusCode).toBe(200)
  })

  it('fails 409 QUESTION_CONFLICT when an item is already closed (R42)', async () => {
    const test = appWithDeps()
    const first = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1'] })
    expect(first.statusCode).toBe(200)
    const res = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', skipped: true }],
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('QUESTION_CONFLICT')
  })

  it('fails 400 INVALID_ANSWER before settling anything (E39/R42/R15)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', choiceIds: ['c_1', 'c_2'] }],
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ANSWER')
    const late = await call(test.app, 'POST', '/api/v1/questions/q_1', { choiceIds: ['c_1'] })
    expect(late.statusCode).toBe(200)
  })

  it('falls back to sequential single answers when the facet has no answerBatch', async () => {
    const test = makeDeps()
    const { questions, ...rest } = test.deps
    const app = buildTestApp((instance) => {
      if (questions === undefined) throw new Error('questions facet missing')
      const { answerBatch: _batch, ...single } = questions
      void _batch
      registerApprovalRoutes(instance, { ...rest, questions: single })
    })
    const res = await call(app, 'POST', '/api/v1/questions/batch', {
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', skipped: true }],
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { questions: { id: string; answer?: unknown }[] }
    expect(body.questions[0]).toMatchObject({ id: 'q_1', answer: { choiceIds: ['c_1'] } })
    expect(body.questions[1]).toMatchObject({ id: 'q_2' })
    expect(body.questions[1]?.answer).toBeUndefined()
    expect(test.questions.batchCalls).toHaveLength(0)
  })
})
