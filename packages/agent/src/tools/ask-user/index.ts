import type { QuestionAnswer } from '@infinia/v2-protocol'

import type { Tool, ToolContext, ToolQuestionBroker, ToolResult } from '../types.js'

import {
  ASK_USER_ERROR_CODES,
  AskUserInputSchema,
  resolveAskUserInput,
  resolveBatchQuestions,
} from './schema.js'
import type { AskUserInput, AskUserResolvedQuestion } from './schema.js'

/**
 * The `ask-user` tool (builtin.md §ask-user 〔2026-12-03 补〕 + 〔2026-12-04
 * 补〕): hands one question — or a batch card of 1–4 questions (R42) — to the
 * user and waits for the answer before continuing. It changes nothing — hence
 * `read + workspace`, usable in read-only sessions and never gated by
 * approvals. All waiting lives in the injected `QuestionBroker` reached
 * through `ToolContext.questions`; the tool itself stays I/O-free and maps
 * the broker's outcomes onto tool results.
 *
 * Batch execution (R42): every item becomes one broker ask sharing
 * `groupId` = this call's `callId`; the tool resolves when ALL items are
 * answered or when the card is submitted (unanswered items arrive as the
 * broker's `skipped` outcome → `answer: null, skipped: true`). The card's
 * single deadline, its cancel behaviour and the batch submission live in the
 * broker; the tool only aggregates. Flat single-question inputs behave
 * exactly as before R42.
 */

export {
  ASK_USER_ERROR_CODES,
  ASK_USER_MAX_CHOICES,
  ASK_USER_MAX_CHOICE_CHARS,
  ASK_USER_MAX_CHOICE_DESCRIPTION_CHARS,
  ASK_USER_MAX_HEADER_CHARS,
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_MAX_QUESTION_CHARS,
  AskUserInputSchema,
  resolveAskUserInput,
} from './schema.js'
export type { AskUserInput } from './schema.js'

/** One entry of the R42 structured batch output. */
interface AskUserAnswerEntry {
  question: string
  answer: QuestionAnswer | null
  skipped: boolean
}

/** The model-visible answer text: chosen option labels, then the free text. */
function answerText(spec: AskUserResolvedQuestion, answer: QuestionAnswer): string {
  const labels = answer.choiceIds.map((id) => spec.choices.find((choice) => choice.id === id)?.label ?? id)
  const parts = [...labels]
  if (answer.text !== undefined && answer.text.length > 0) parts.push(answer.text)
  return parts.join(', ')
}

/** One `Q<n>: / A:` block per question, blocks separated by a blank line. */
function renderBlocks(specs: readonly AskUserResolvedQuestion[], answers: readonly AskUserAnswerEntry[]): string {
  return specs
    .map((spec, position) => {
      const entry = answers[position]
      if (entry === undefined || entry.skipped || entry.answer === null) {
        return `Q${position + 1}: ${spec.text}\nA: (skipped)`
      }
      return `Q${position + 1}: ${spec.text}\nA: ${answerText(spec, entry.answer)}`
    })
    .join('\n\n')
}

/** R42 batch path: ask every item, await the whole card, aggregate. */
async function executeBatch(
  specs: readonly AskUserResolvedQuestion[],
  broker: ToolQuestionBroker,
): Promise<ToolResult> {
  const results = await Promise.all(specs.map((spec) => broker.ask(spec)))
  if (results.some((result) => result.outcome.status === 'timeout')) {
    return {
      ok: false,
      error: {
        code: ASK_USER_ERROR_CODES.timeout,
        message: 'the question card timed out without enough answers; treat it as unanswered and continue without it',
      },
    }
  }
  if (results.some((result) => result.outcome.status === 'cancelled')) {
    return {
      ok: false,
      error: {
        code: ASK_USER_ERROR_CODES.cancelled,
        message: 'the question card was cancelled before it was answered',
      },
    }
  }
  const answers: AskUserAnswerEntry[] = specs.map((spec, position) => {
    const outcome = results[position]?.outcome
    if (outcome?.status !== 'answered') return { question: spec.text, answer: null, skipped: true }
    return { question: spec.text, answer: outcome.answer, skipped: false }
  })
  return { ok: true, output: { text: renderBlocks(specs, answers), answers } }
}

export function createAskUserTool(): Tool<AskUserInput> {
  return {
    name: 'ask-user',
    description: 'Ask the user a question and wait for their answer before continuing.',
    inputSchema: AskUserInputSchema,
    capability: { effect: 'read', scope: 'workspace' },
    async execute(input: AskUserInput, ctx: ToolContext): Promise<ToolResult> {
      const broker = ctx.questions
      if (broker === undefined) {
        return {
          ok: false,
          error: {
            code: ASK_USER_ERROR_CODES.unavailable,
            message: 'no question broker is wired into this session, so ask-user cannot wait for an answer',
          },
        }
      }
      if ('questions' in input) {
        const specs = resolveBatchQuestions(input, ctx.callId)
        return executeBatch(specs, broker)
      }
      const result = await broker.ask(resolveAskUserInput(input))
      if (result.outcome.status === 'answered') {
        return { ok: true, output: { answer: result.outcome.answer } }
      }
      if (result.outcome.status === 'timeout') {
        return {
          ok: false,
          error: {
            code: ASK_USER_ERROR_CODES.timeout,
            message: 'the question timed out without an answer; treat it as unanswered and continue without it',
          },
        }
      }
      return {
        ok: false,
        error: {
          code: ASK_USER_ERROR_CODES.cancelled,
          message: 'the question was cancelled before it was answered',
        },
      }
    },
    target: () => 'user',
    summarize: (output) => {
      const answers = (output as { answers?: unknown }).answers
      if (Array.isArray(answers)) {
        const answered = answers.filter((entry) => (entry as { skipped?: unknown }).skipped === false).length
        const skipped = answers.length - answered
        const noun = answers.length === 1 ? 'question' : 'questions'
        return `asked user ${String(answers.length)} ${noun} (${String(answered)} answered, ${String(skipped)} skipped)`
      }
      const answer = (output as { answer?: { choiceIds?: unknown; text?: unknown } }).answer
      const count = Array.isArray(answer?.choiceIds) ? answer.choiceIds.length : 0
      const hasText = typeof answer?.text === 'string' && answer.text.length > 0
      const noun = count === 1 ? 'choice' : 'choices'
      if (count > 0 && hasText) return `asked user (answered with ${count} ${noun} and free text)`
      if (count > 0) return `asked user (answered with ${count} ${noun})`
      return 'asked user (answered with free text)'
    },
  }
}
