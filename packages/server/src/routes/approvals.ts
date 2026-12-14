import type { FastifyInstance } from 'fastify'

import { AnswerQuestionBodySchema, AnswerQuestionsBodySchema } from '@infinia/v2-protocol'
import type { AnswerQuestionBody, BatchAnswerItem, Question } from '@infinia/v2-protocol'
import type { ApprovalDecision } from '@infinia/v2-agent'

import { ApiError } from '../errors.js'
import { invalidBody } from './helpers.js'
import type { SessionRoutesDeps } from './helpers.js'

/**
 * Approval and question routes (S-15 route table「审批与提问」): resolve an
 * approval (R12/R13) and read/answer questions (R14/R15) plus the R42 batch
 * submission. Asking, timeouts and cancels are server-side; the client can
 * only resolve.
 */

type ApprovalRouteDeps = Pick<SessionRoutesDeps, 'approvals' | 'questions'>

export function registerApprovalRoutes(app: FastifyInstance, deps: ApprovalRouteDeps): void {
  // POST /api/v1/approvals/:id — R12: decision is one of the three enum
  // values (400 INVALID_DECISION otherwise); unknown → 404, already resolved
  // → 409. R12a〔2026-12-03 补〕: the body may carry the elicitation `form`
  // (flat scalar values); it rides to the session seam untouched — semantic
  // validation against the requested schema happens in the facet (S-07 R16).
  // The seam returns the materialized Approval resource.
  app.post('/api/v1/approvals/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = parseResolveBody(request.body)
    return deps.approvals.resolve(id, parsed.decision, parsed.form)
  })

  // The question routes register only when the composition root wires the
  // facet (no question producer exists in this build — see helpers.ts).
  const questions = deps.questions
  if (questions === undefined) return

  // POST /api/v1/questions/batch — R42〔2026-12-04 补〕: one call submits a
  // whole ask-user question card (`{answers:[{questionId, choiceIds?, text?,
  // skipped?}]}`). Response `200 {questions}` aligned with the request
  // order. When the facet wires `answerBatch` the submission is atomic
  // (validated before anything settles, skipped items close without an
  // answer, uncovered group siblings are skipped); the fallback answers the
  // answered items one by one through the R15 seam and echoes the skipped
  // ones via GET semantics.
  app.post('/api/v1/questions/batch', async (request) => {
    const parsed = AnswerQuestionsBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const items = parsed.data.answers
    if (questions.answerBatch !== undefined) {
      const submitted = await withDetails(questions.answerBatch(items))
      return { questions: submitted }
    }
    return { questions: await withDetails(answerSequentially(questions, items)) }
  })

  // GET /api/v1/questions/:id — R14: the client may re-fetch the full question.
  app.get('/api/v1/questions/:id', async (request) => {
    const { id } = request.params as { id: string }
    return questions.get(id)
  })

  // POST /api/v1/questions/:id — R15: shape via the protocol schema (400
  // INVALID_BODY), answer semantics via the service (400 INVALID_ANSWER with
  // details, 409 QUESTION_CONFLICT, 404 QUESTION_NOT_FOUND).
  app.post('/api/v1/questions/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = AnswerQuestionBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    return withDetails(questions.answer(id, parsed.data))
  })
}

/**
 * R42 fallback for facets without `answerBatch`: answered items go through
 * the R15 seam one by one; skipped items are echoed via `get` (they carry no
 * answer to apply). The response stays aligned with the request order, but
 * the pending group siblings of a submitted card are NOT settled by this
 * path — full card semantics need the wired `answerBatch` (see helpers.ts).
 */
async function answerSequentially(
  questions: { get(questionId: string): Promise<Question>; answer(questionId: string, answer: AnswerQuestionBody): Promise<Question> },
  items: readonly BatchAnswerItem[],
): Promise<Question[]> {
  const resolved: Question[] = []
  for (const item of items) {
    if (item.skipped === true) {
      resolved.push(await questions.get(item.questionId))
      continue
    }
    resolved.push(
      await questions.answer(item.questionId, {
        choiceIds: item.choiceIds ?? [],
        ...(item.text === undefined ? {} : { text: item.text }),
      }),
    )
  }
  return resolved
}

/** The parsed resolve body: the decision plus the optional elicitation form. */
interface ParsedResolveBody {
  decision: ApprovalDecision
  form: Record<string, string | number | boolean> | undefined
}

/**
 * R12/R12a body parsing: one JSON object whose only fields are `decision`
 * (three-value enum → INVALID_DECISION otherwise) and the optional `form`
 * (flat object of string/number/boolean values → INVALID_BODY otherwise,
 * `details.path:"form"`). The enum deliberately excludes `timeout`/`cancel`
 * — those endings are server-side only (R13).
 */
function parseResolveBody(body: unknown): ParsedResolveBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalidBodyAt('body', 'the request body must be a single JSON object')
  }
  const record = body as Record<string, unknown>
  const offender = Object.keys(record).find((key) => key !== 'decision' && key !== 'form')
  if (offender !== undefined) {
    throw invalidBodyAt(offender, `unknown body field '${offender}' (R6)`)
  }
  const value = record['decision']
  if (value !== 'allow-once' && value !== 'allow-always' && value !== 'deny') {
    throw new ApiError({
      code: 'INVALID_DECISION',
      message: 'decision must be one of allow-once, allow-always, deny (R12)',
      details: { path: 'decision' },
    })
  }
  const rawForm = record['form']
  if (rawForm === undefined) return { decision: value, form: undefined }
  if (typeof rawForm !== 'object' || rawForm === null || Array.isArray(rawForm)) {
    throw invalidBodyAt('form', 'form must be an object of string/number/boolean values (R12a)')
  }
  const form: Record<string, string | number | boolean> = {}
  for (const [key, entry] of Object.entries(rawForm)) {
    if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
      throw invalidBodyAt('form', `form.${key} must be a string, number or boolean (R12a)`)
    }
    form[key] = entry
  }
  return { decision: value, form }
}

/**
 * The error envelope only carries `details` for server `ApiError`s; service
 * errors carrying structured `details` (e.g. INVALID_ANSWER → choiceIds) are
 * re-wrapped so `details.path` reaches the client (E15).
 */
async function withDetails(promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise
  } catch (error) {
    if (typeof error !== 'object' || error === null) throw error
    const carrier = error as { code?: unknown; message?: unknown; details?: unknown }
    if (typeof carrier.code !== 'string' || typeof carrier.message !== 'string') throw error
    if (carrier.details === undefined) throw error
    throw new ApiError({ code: carrier.code, message: carrier.message, details: carrier.details })
  }
}

function invalidBodyAt(path: string, message: string): ApiError {
  return new ApiError({ code: 'INVALID_BODY', message, details: { path } })
}
