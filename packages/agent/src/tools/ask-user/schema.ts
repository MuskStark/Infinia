import { z } from 'zod'

import type { QuestionCardinality, QuestionChoice } from '@infinia/v2-protocol'

/**
 * ask-user input schemas (builtin.md §ask-user 〔2026-12-03 补〕 + 〔2026-12-04
 * 补〕; design reference: ZCode tool/06-ask-user-question.md). Two shapes,
 * never mixed — a strict union so a payload carrying both `question` and
 * `questions` fails every branch (INVALID_INPUT from the runner):
 *
 * - flat (unchanged behaviour): one question with `choices`/`cardinality`/
 *   `allowFreeText`;
 * - batch (R42): 1–4 items of `{question, options?, multiple?, header?,
 *   allowFreeText?}`, where `options` are plain strings mapped to choices
 *   with `id = label = the option`, `multiple` maps to `cardinality` and
 *   `header` (≤12 chars) is the UI chip label.
 */

export const ASK_USER_MAX_QUESTION_CHARS = 2000
export const ASK_USER_MAX_CHOICES = 20
export const ASK_USER_MAX_CHOICE_CHARS = 200
/** 〔2026-12-15 补 · card V-F〕: optional choice description bound (builtin.md §ask-user). */
export const ASK_USER_MAX_CHOICE_DESCRIPTION_CHARS = 500
export const ASK_USER_MAX_QUESTIONS = 4
export const ASK_USER_MAX_HEADER_CHARS = 12

/** Tool-side error codes (builtin.md; INVALID_INPUT comes from the runner). */
export const ASK_USER_ERROR_CODES = {
  timeout: 'QUESTION_TIMEOUT',
  unavailable: 'QUESTION_UNAVAILABLE',
  cancelled: 'CANCELLED',
} as const

const AskUserChoiceSchema = z.strictObject({
  id: z.string().min(1).max(ASK_USER_MAX_CHOICE_CHARS),
  label: z.string().min(1).max(ASK_USER_MAX_CHOICE_CHARS),
  /** 〔2026-12-15 补 · card V-F〕: user-facing supplement, 1–500 chars. */
  description: z.string().min(1).max(ASK_USER_MAX_CHOICE_DESCRIPTION_CHARS).optional(),
})

const FlatAskUserSchema = z
  .strictObject({
    question: z.string().min(1).max(ASK_USER_MAX_QUESTION_CHARS),
    choices: z.array(AskUserChoiceSchema).max(ASK_USER_MAX_CHOICES).optional(),
    cardinality: z.enum(['single', 'multiple']).optional(),
    allowFreeText: z.boolean().optional(),
  })
  .superRefine((value, issues) => {
    const choices = value.choices ?? []
    if (choices.length === 0 && value.allowFreeText !== true) {
      issues.addIssue({
        code: 'custom',
        path: ['choices'],
        message: 'questions without choices must set allowFreeText',
      })
    }
    const seen = new Set<string>()
    for (const choice of choices) {
      if (seen.has(choice.id)) {
        issues.addIssue({ code: 'custom', path: ['choices'], message: `duplicate choice id "${choice.id}"` })
      }
      seen.add(choice.id)
    }
  })

const BatchAskUserItemSchema = z
  .strictObject({
    question: z.string().min(1).max(ASK_USER_MAX_QUESTION_CHARS),
    options: z.array(z.string().min(1).max(ASK_USER_MAX_CHOICE_CHARS)).max(ASK_USER_MAX_CHOICES).optional(),
    multiple: z.boolean().optional(),
    header: z.string().min(1).max(ASK_USER_MAX_HEADER_CHARS).optional(),
    allowFreeText: z.boolean().optional(),
  })
  .superRefine((item, issues) => {
    const options = item.options ?? []
    if (options.length === 0 && item.allowFreeText !== true) {
      issues.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'batch questions without options must set allowFreeText',
      })
    }
    const seen = new Set<string>()
    for (const option of options) {
      if (seen.has(option)) {
        issues.addIssue({ code: 'custom', path: ['options'], message: `duplicate option "${option}"` })
      }
      seen.add(option)
    }
  })

const BatchAskUserSchema = z.strictObject({
  questions: z.array(BatchAskUserItemSchema).min(1).max(ASK_USER_MAX_QUESTIONS),
})

export const AskUserInputSchema = z.union([FlatAskUserSchema, BatchAskUserSchema])
export type AskUserInput = z.infer<typeof AskUserInputSchema>

/** The flat (single-question) member of the union. */
export type AskUserFlatInput = z.infer<typeof FlatAskUserSchema>
/** The batch (R42) member of the union. */
export type AskUserBatchInput = z.infer<typeof BatchAskUserSchema>
export type AskUserBatchItem = z.infer<typeof BatchAskUserItemSchema>

/** Resolved Question fields the broker receives. */
export interface AskUserResolvedInput {
  text: string
  choices: QuestionChoice[]
  cardinality: QuestionCardinality
  allowFreeText: boolean
}

/** A resolved batch member: the flat fields plus the R42 group fields. */
export interface AskUserResolvedQuestion extends AskUserResolvedInput {
  header?: string
  groupId: string
  index: number
  total: number
}

export function resolveAskUserInput(input: AskUserFlatInput): AskUserResolvedInput {
  return {
    text: input.question,
    // Card V-F: the description rides through verbatim when the model gave one.
    choices: (input.choices ?? []).map((choice) => ({
      id: choice.id,
      label: choice.label,
      ...(choice.description === undefined ? {} : { description: choice.description }),
    })),
    cardinality: input.cardinality ?? 'single',
    allowFreeText: input.allowFreeText ?? false,
  }
}

/**
 * R42: one resolved broker spec per batch item. `groupId` is the tool call id
 * shared by the whole card, `index` is 1-based, `total` the card size; the
 * broker copies them onto the Question resource and the asked frame.
 */
export function resolveBatchQuestions(batch: AskUserBatchInput, groupId: string): AskUserResolvedQuestion[] {
  const total = batch.questions.length
  return batch.questions.map((item, position) => ({
    text: item.question,
    choices: (item.options ?? []).map((option) => ({ id: option, label: option })),
    cardinality: item.multiple === true ? 'multiple' : 'single',
    allowFreeText: item.allowFreeText ?? false,
    ...(item.header === undefined ? {} : { header: item.header }),
    groupId,
    index: position + 1,
    total,
  }))
}
