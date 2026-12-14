import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Approval/question routes with the S-15 examples: E12 resolve, E13 invalid
// decision, E14 double resolve, E15 cardinality violation.

const E12_APPROVAL = {
  id: 'a_1',
  sessionId: 's_1',
  turnId: 't_1',
  callId: 'call_1',
  title: '运行命令',
  command: 'yarn test',
  reason: '执行类工具需要批准',
  options: ['allow-once', 'allow-always', 'deny'],
  decision: 'allow-always',
  by: 'user',
  resolvedAt: '2026-12-01T09:00:00Z',
}

const QUESTION = {
  id: 'q_1',
  sessionId: 's_1',
  turnId: 't_1',
  text: '选一个方案',
  choices: [
    { id: 'c_1', label: '方案一' },
    { id: 'c_2', label: '方案二' },
    { id: 'c_3', label: '方案三' },
  ],
  cardinality: 'single',
  allowFreeText: true,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('approvals api', () => {
  it('resolves an approval with allow-always (E12)', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, E12_APPROVAL))
    const approval = await api.approvals.resolveApproval('a_1', { decision: 'allow-always' })
    expect(approval.decision).toBe('allow-always')
    expect(approval.by).toBe('user')
    expect(approval.resolvedAt).not.toBeNull()
    expect(requests[0]!.url.pathname).toBe('/api/v1/approvals/a_1')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({ decision: 'allow-always' })
  })

  it('reports INVALID_DECISION with details.path (E13)', async () => {
    const { api } = withApi(() =>
      envelopeError(400, 'INVALID_DECISION', 'unknown decision', { path: 'decision' }),
    )
    await expect(
      api.approvals.resolveApproval('a_1', { decision: 'allow' as 'allow-once' }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_DECISION', details: { path: 'decision' } })
  })

  it('reports APPROVAL_CONFLICT on a double resolve (E14)', async () => {
    const { api } = withApi(() => envelopeError(409, 'APPROVAL_CONFLICT', 'already resolved'))
    await expect(
      api.approvals.resolveApproval('a_1', { decision: 'deny' }),
    ).rejects.toMatchObject({ status: 409, code: 'APPROVAL_CONFLICT' })
  })
})

describe('questions api', () => {
  it('fetches the full question behind a notification (R14)', async () => {
    const { api } = withApi(() => jsonResponse(200, QUESTION))
    const question = await api.approvals.getQuestion('q_1')
    expect(question.choices.map((choice) => choice.id)).toEqual(['c_1', 'c_2', 'c_3'])
    expect(question.cardinality).toBe('single')
  })

  it('answers a question and reports INVALID_ANSWER (E15)', async () => {
    const { api, requests } = withApi((request) =>
      (JSON.parse(request.bodyText!) as { choiceIds?: string[] }).choiceIds?.length === 2
        ? envelopeError(400, 'INVALID_ANSWER', 'single choice expects one id', {
            path: 'choiceIds',
          })
        : jsonResponse(200, {
            ...QUESTION,
            answer: { choiceIds: ['c_3'] },
            answeredAt: '2026-12-01T09:30:00Z',
          }),
    )
    const answered = await api.approvals.answerQuestion('q_1', { choiceIds: ['c_3'] })
    expect(answered.answer?.choiceIds).toEqual(['c_3'])
    await expect(
      api.approvals.answerQuestion('q_1', { choiceIds: ['c_1', 'c_2'] }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_ANSWER', details: { path: 'choiceIds' } })
  })

  it('reports QUESTION_NOT_FOUND (route table)', async () => {
    const { api } = withApi(() => envelopeError(404, 'QUESTION_NOT_FOUND', 'no such question'))
    await expect(api.approvals.getQuestion('q_missing')).rejects.toMatchObject({
      status: 404,
      code: 'QUESTION_NOT_FOUND',
    })
  })

  it('submits a question card as one batch call (S-15 R42/E38)', async () => {
    const { api, requests } = withApi(() =>
      jsonResponse(200, {
        questions: [
          { ...QUESTION, answer: { choiceIds: ['c_1'] }, answeredAt: '2026-12-01T09:30:00Z' },
          { ...QUESTION, id: 'q_2' },
        ],
      }),
    )
    const questions = await api.approvals.answerQuestions([
      { questionId: 'q_1', choiceIds: ['c_1'] },
      { questionId: 'q_2', skipped: true },
    ])
    expect(questions.map((question) => question.id)).toEqual(['q_1', 'q_2'])
    expect(requests[0]!.url.pathname).toBe('/api/v1/questions/batch')
    expect(JSON.parse(requests[0]!.bodyText!)).toEqual({
      answers: [{ questionId: 'q_1', choiceIds: ['c_1'] }, { questionId: 'q_2', skipped: true }],
    })
  })
})
