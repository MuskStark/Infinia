import type { Question, QuestionAnswer } from '@infinia/v2-protocol'

import { QuestionBrokerError } from '../questions/index.js'
import type { QuestionBatchAnswerItem } from '../questions/index.js'
import type { TurnFrame } from '../turn/frames.js'

import type { OutboxEntry, SessionRuntime } from './session-wiring.js'

/**
 * The session-side question orchestration helpers: the single-answer path
 * (`answerSessionQuestion`, moved here from `session-wiring.ts` so the
 * wiring module stays under the 500-line gate, card C26) and the R42 batch
 * card submission it inspired (builtin.md §ask-user 〔2026-12-04 补〕, S-15
 * R42, specs/session R24/E18–E21) — `POST /api/v1/questions/batch` reaches
 * the batch through the host facet. Both share the lookup and append
 * pipeline: locate the owning runtime, settle through its broker, append the
 * `question.answered` frames through the SAME append → fold → publish outbox
 * as every frame, stripping the ask-time `seq` — the log assigns the real
 * `seq`.
 */

/** What answering a question yields: the owning runtime, resource, frame. */
export interface SettledQuestion {
  /** The session whose broker asked; the caller enqueues through it. */
  runtime: SessionRuntime
  question: Question
  /** `question.answered` frame; the log assigns its real `seq` on append. */
  frame: TurnFrame | null
}

/**
 * Answers `questionId` on the session whose broker asked it (builtin.md
 * §ask-user 〔2026-12-03 补〕) and strips the broker frame's ask-time `seq`
 * for re-append. `null` when no runtime knows the id (the caller raises
 * QUESTION_NOT_FOUND); QUESTION_CONFLICT / INVALID_ANSWER propagate.
 */
export function answerSessionQuestion(
  runtimes: Iterable<SessionRuntime>,
  questionId: string,
  answer: QuestionAnswer,
): SettledQuestion | null {
  for (const runtime of runtimes) {
    if (!runtime.questions.knows(questionId)) continue
    const resolution = runtime.questions.answer(questionId, answer)
    const answered = resolution.events[0]
    // Payload correlates with the literal type; TS cannot express it (as runner.ts).
    const frame =
      answered === undefined
        ? null
        : ({ ts: answered.ts, sessionId: answered.sessionId, turnId: answered.turnId, type: answered.type, payload: answered.payload } as TurnFrame)
    return { runtime, question: resolution.question, frame }
  }
  return null
}

/** What appending one settled card yields for the caller. */
export interface SettledQuestionBatch {
  /** The Question resources, one per request item, aligned by request order. */
  questions: Question[]
}

/** The append seam of the session orchestrator (S-04 R2 pipeline). */
export type QuestionBatchAppend = (runtime: SessionRuntime, entry: OutboxEntry) => Promise<void>

/**
 * Answers a whole card: locates every item's runtime, settles through the
 * brokers, appends+publishes the answered frames in request order and returns
 * the Question views aligned with the request (skipped items carry no
 * `answer`). Errors are the brokers' coded QUESTION_NOT_FOUND /
 * QUESTION_CONFLICT / INVALID_ANSWER, raised before any frame is appended.
 */
export async function answerSessionQuestionBatch(
  runtimes: Iterable<SessionRuntime>,
  items: readonly QuestionBatchAnswerItem[],
  append: QuestionBatchAppend,
): Promise<Question[]> {
  // Phase 1 — locate before touching any broker (R24 all-or-nothing). The
  // runtimes iterable is materialized once: `SessionService.runtimes.values()`
  // is a one-shot iterator and every item needs the full pass.
  const runtimeList = [...runtimes]
  const owners: SessionRuntime[] = items.map((item) => {
    for (const runtime of runtimeList) {
      if (runtime.questions.knows(item.questionId)) return runtime
    }
    throw new QuestionBrokerError('QUESTION_NOT_FOUND', `no pending question '${item.questionId}'`)
  })

  // Phase 2 — settle per owning broker, keeping each item's request slot.
  const groups = new Map<SessionRuntime, { slots: number[]; brokerItems: QuestionBatchAnswerItem[] }>()
  owners.forEach((runtime, index) => {
    const item = items[index]!
    let group = groups.get(runtime)
    if (group === undefined) {
      group = { slots: [], brokerItems: [] }
      groups.set(runtime, group)
    }
    group.slots.push(index)
    group.brokerItems.push(item)
  })

  const questions: Question[] = new Array<Question>(items.length)
  for (const [runtime, group] of groups) {
    const resolution = runtime.questions.answerBatch(group.brokerItems)
    group.slots.forEach((slot, position) => {
      questions[slot] = resolution.questions[position]!
    })
    // The answered frames, in request order: strip the ask-time `seq` (the
    // log assigns the real one) and ride the single path's outbox pipeline.
    // Payload correlates with the literal type; TS cannot express it (as runner.ts).
    for (const event of resolution.events) {
      const frame = {
        ts: event.ts,
        sessionId: event.sessionId,
        turnId: event.turnId,
        type: event.type,
        payload: event.payload,
      } as TurnFrame
      await append(runtime, { kind: 'frame', frame })
    }
  }
  return questions
}
