import { z } from 'zod'

/**
 * Question resource (S-15 资源字段表「Question」). Lives in its own leaf
 * module (no imports from `events.ts`) so the §3.3 `question.asked` frame
 * can reuse the exact resource shape without an import cycle through
 * `approval.ts`, which re-exports everything from here.
 */

export const QuestionCardinalities = ['single', 'multiple'] as const
export const QuestionCardinalitySchema = z.enum(QuestionCardinalities)
export type QuestionCardinality = (typeof QuestionCardinalities)[number]

export const QuestionChoiceSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  /**
   * 〔2026-12-15 补 · card V-F〕: the user-facing supplement shown under the
   * label (builtin.md §ask-user 〔2026-12-15 补〕 / specs/http Question
   * resource table). Carried verbatim on the resource and the
   * `question.asked` frame; omitted = no description line.
   */
  description: z.string().min(1).max(500).optional(),
})
export type QuestionChoice = z.infer<typeof QuestionChoiceSchema>

export const QuestionAnswerSchema = z.strictObject({
  choiceIds: z.array(z.string()),
  text: z.string().optional(),
})
export type QuestionAnswer = z.infer<typeof QuestionAnswerSchema>

export const QuestionSchema = z.strictObject({
  id: z.string().startsWith('q_'),
  /** Same id the question notification carried (R14). */
  sessionId: z.string(),
  turnId: z.string(),
  text: z.string(),
  /** May be empty (free-text-only questions). */
  choices: z.array(QuestionChoiceSchema),
  /** Meaningless while `choices` is empty. */
  cardinality: QuestionCardinalitySchema,
  allowFreeText: z.boolean(),
  /** Appears after answering. */
  answer: QuestionAnswerSchema.optional(),
  answeredAt: z.iso.datetime().optional(),
  /**
   * R42〔2026-12-04 补〕: ask-user batch questions (builtin.md §ask-user
   * 〔2026-12-04 补〕) — the additive group fields ride the `question.asked`
   * frame (payload = this resource verbatim). `groupId` is the tool call id
   * every question of one card shares; `index` is 1-based within the card and
   * `total` the card size; `header` is the short UI chip label (≤12 chars).
   * Single questions carry none of them; absent reads as before R42.
   */
  header: z.string().max(12).optional(),
  groupId: z.string().optional(),
  index: z.number().int().min(1).optional(),
  total: z.number().int().min(1).optional(),
  /**
   * 〔2026-12-04 补 · card C34〕: view marker — present (always `true`) only
   * after a skipped `question.answered` frame (`{questionId, skipped:true}`,
   * S-15 R42 补注 / E44) folds; the asked frame never carries it and a
   * question marked skipped never carries `answer`.
   */
  skipped: z.boolean().optional(),
})
export type Question = z.infer<typeof QuestionSchema>

/**
 * R42〔2026-12-04 补〕: one item of the batch answer body. `skipped:true`
 * closes the question without an answer (the card was submitted unanswered);
 * it must not carry `choiceIds`/`text`. A plain item needs at least one of
 * them — the same R15 rule as the single-question body.
 */
export const BatchAnswerItemSchema = z
  .strictObject({
    questionId: z.string().min(1),
    choiceIds: z.array(z.string()).optional(),
    text: z.string().optional(),
    skipped: z.boolean().optional(),
  })
  .refine(
    (item) =>
      item.skipped === true
        ? item.choiceIds === undefined && item.text === undefined
        : item.choiceIds !== undefined || item.text !== undefined,
    'a skipped item takes no answer; a plain item needs choiceIds or text (R42)',
  )
export type BatchAnswerItem = z.infer<typeof BatchAnswerItemSchema>

/** R42 body of `POST /api/v1/questions/batch`: one submission per card. */
export const AnswerQuestionsBodySchema = z.strictObject({
  answers: z.array(BatchAnswerItemSchema).min(1),
})
export type AnswerQuestionsBody = z.infer<typeof AnswerQuestionsBodySchema>

/** R42 response envelope: one Question per body item, aligned by order. */
export const AnsweredQuestionsSchema = z.strictObject({
  questions: z.array(QuestionSchema),
})
export type AnsweredQuestions = z.infer<typeof AnsweredQuestionsSchema>
