import {
  AnsweredQuestionsSchema,
  ApprovalSchema,
  QuestionSchema,
  type AnswerQuestionBody,
  type Approval,
  type BatchAnswerItem,
  type Question,
  type ResolveApprovalBody,
} from '@infinia/v2-protocol'

import {
  fetchResource,
  type ApiContext,
  type RequestOptions,
} from './http.js'

/**
 * Approval and question routes (S-15 路由表「审批与提问」域, 4 routes).
 * HTTP only resolves; asking, timeouts and cancels are server-side (R13).
 */
export function createApprovalsApi(ctx: ApiContext) {
  return {
    /** POST /approvals/:id — 200 with the resolved Approval (E12). */
    resolveApproval(
      id: string,
      body: ResolveApprovalBody,
      options: RequestOptions = {},
    ): Promise<Approval> {
      return fetchResource(
        ctx,
        ApprovalSchema,
        'POST',
        `/api/v1/approvals/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    /** GET /questions/:id — the full question behind a notification (R14). */
    getQuestion(id: string, options: RequestOptions = {}): Promise<Question> {
      return fetchResource(
        ctx,
        QuestionSchema,
        'GET',
        `/api/v1/questions/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** POST /questions/:id — answer with choices and/or free text (R15). */
    answerQuestion(
      id: string,
      body: AnswerQuestionBody,
      options: RequestOptions = {},
    ): Promise<Question> {
      return fetchResource(
        ctx,
        QuestionSchema,
        'POST',
        `/api/v1/questions/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    /**
     * POST /questions/batch — submit a whole ask-user question card as one
     * call (S-15 R42/E38): answered and skipped items, one Question per item
     * in the response, aligned with the request order.
     */
    answerQuestions(
      answers: readonly BatchAnswerItem[],
      options: RequestOptions = {},
    ): Promise<Question[]> {
      return fetchResource(
        ctx,
        AnsweredQuestionsSchema,
        'POST',
        '/api/v1/questions/batch',
        { body: { answers } },
        options.signal,
      ).then((envelope) => envelope.questions)
    },
  }
}

export type ApprovalsApi = ReturnType<typeof createApprovalsApi>
