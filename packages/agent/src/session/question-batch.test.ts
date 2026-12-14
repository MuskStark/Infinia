import { describe, expect, it } from 'vitest'

import type { Question } from '@infinia/v2-protocol'

import { createAskUserTool } from '../tools/ask-user/index.js'
import { ToolRegistry } from '../tools/registry.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { createRig, modelSession, ofType, T0_MS } from './orchestrator-rig.js'
import type { Rig } from './orchestrator-rig.js'

/**
 * SessionService.answerQuestionBatch (S-15 R42, specs/session R24/E18–E21):
 * one call settles a whole ask-user card — answered items append+publish
 * their `question.answered` frames in request order through the same outbox
 * pipeline as the single path, skipped items settle without frames, and any
 * invalid item fails the whole batch before anything settles (all-or-nothing).
 */

function registryWithAskUser(): ToolRegistry {
  const registry = new ToolRegistry()
  registry.register(createAskUserTool())
  return registry
}

const CARD_ARGUMENTS = JSON.stringify({
  questions: [
    { question: '用哪种数据库?', options: ['SQLite', 'PostgreSQL'] },
    { question: '启用哪些模块?', options: ['auth', 'sync'], multiple: true },
  ],
})

function batchAskScript(startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId: 'c_1', name: 'ask-user' } },
      { at: startAt, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: CARD_ARGUMENTS } },
      { at: startAt, event: { type: 'tool_call.end', callId: 'c_1' } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

function textScript(startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: '都选好了。' } },
      { at: startAt, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

async function parkedCard(rig: Rig) {
  const sessionId = await modelSession(rig)
  const started = await rig.service.startTurn(sessionId, { text: '问我' })
  await waitFor(() => rig.service.get(sessionId).pendingQuestion !== null)
  return { sessionId, started }
}

const seqOf = (events: ReturnType<typeof ofType>, type: string): number =>
  events.find((event) => event.type === type)?.seq ?? -1

describe('SessionService.answerQuestionBatch (S-15 R42, specs/session R24)', () => {
  it('settles a card with one answer and one skip: answer frame + C34 skipped frame, tool continues (E18/E23)', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [batchAskScript(T0_MS + 100), textScript(T0_MS + 5000)],
    })
    const { sessionId, started } = await parkedCard(rig)

    const views = await rig.service.answerQuestionBatch([
      { questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } },
      { questionId: 'q_2' },
    ])
    expect(views).toHaveLength(2)
    expect(views[0]).toMatchObject({ id: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
    expect(views[0]?.answeredAt).toBeTypeOf('string')
    expect(views[1]?.id).toBe('q_2')
    expect(views[1]?.answer).toBeUndefined()

    const outcome = await started.done
    expect(outcome.status).toBe('completed')

    // C34 (supersedes E18's single-frame wording): the skipped item closes
    // with its own `{questionId, skipped:true}` frame after the answer frame,
    // both before the ask-user call completed (specs/session R24 补注 / E23).
    const answered = ofType(rig.published, 'question.answered')
    expect(answered).toHaveLength(2)
    expect(answered[0]?.payload).toEqual({ questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
    expect(answered[1]?.payload).toEqual({ questionId: 'q_2', skipped: true })
    expect(seqOf(rig.published, 'question.answered')).toBeLessThan(seqOf(rig.published, 'tool.call.completed'))

    const completed = ofType(rig.published, 'tool.call.completed')[0]
    const summary =
      completed !== undefined && completed.type === 'tool.call.completed' ? completed.payload.summary : ''
    expect(summary).toBe('asked user 2 questions (1 answered, 1 skipped)')
    const lastRequest = rig.chat.requests.at(-1)
    expect(lastRequest?.messages.at(-1)?.content[0]).toMatchObject({ type: 'tool_result', callId: 'c_1', isError: false })

    const state = rig.service.get(sessionId)
    expect(state.status).toBe('idle')
    expect(state.questions.find((question: Question) => question.id === 'q_1')?.answer).toEqual({
      choiceIds: ['PostgreSQL'],
    })
  })

  it('answers both items: two question.answered frames in request order (E21)', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [batchAskScript(T0_MS + 100), textScript(T0_MS + 5000)],
    })
    const { started } = await parkedCard(rig)

    const views = await rig.service.answerQuestionBatch([
      { questionId: 'q_1', answer: { choiceIds: ['SQLite'] } },
      { questionId: 'q_2', answer: { choiceIds: ['auth'] } },
    ])
    expect(views.map((question) => question.answer)).toEqual([
      { choiceIds: ['SQLite'] },
      { choiceIds: ['auth'] },
    ])

    await expect(started.done).resolves.toMatchObject({ status: 'completed' })
    const answered = ofType(rig.published, 'question.answered')
    expect(answered).toHaveLength(2)
    const ids = answered.map((event) => (event.type === 'question.answered' ? event.payload.questionId : ''))
    expect(ids).toEqual(['q_1', 'q_2'])
    expect(answered[0]!.seq).toBeLessThan(answered[1]!.seq)
  })

  it('an unknown id fails the whole batch before anything settles (E19)', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [batchAskScript(T0_MS + 100), textScript(T0_MS + 5000)],
    })
    const { sessionId, started } = await parkedCard(rig)

    await expect(
      rig.service.answerQuestionBatch([{ questionId: 'q_missing', answer: { choiceIds: ['PostgreSQL'] } }]),
    ).rejects.toMatchObject({ code: 'QUESTION_NOT_FOUND' })
    expect(ofType(rig.published, 'question.answered')).toHaveLength(0)

    // Nothing settled: the card still answers cleanly afterwards.
    const views = await rig.service.answerQuestionBatch([
      { questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } },
      { questionId: 'q_2', answer: { choiceIds: ['sync'] } },
    ])
    expect(views).toHaveLength(2)
    expect(views.every((question) => question.answer !== undefined)).toBe(true)
    await expect(started.done).resolves.toMatchObject({ status: 'completed' })
    expect(rig.service.get(sessionId).status).toBe('idle')
  })

  it('an invalid answer fails the whole batch before anything settles (E20)', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [batchAskScript(T0_MS + 100), textScript(T0_MS + 5000)],
    })
    const { sessionId, started } = await parkedCard(rig)

    await expect(
      rig.service.answerQuestionBatch([
        { questionId: 'q_1', answer: { choiceIds: ['SQLite'] } },
        { questionId: 'q_2', answer: { choiceIds: ['auth', 'ghost'] } },
      ]),
    ).rejects.toMatchObject({ code: 'INVALID_ANSWER' })
    expect(ofType(rig.published, 'question.answered')).toHaveLength(0)

    // q_1 was NOT settled by the failed batch (all-or-nothing): the card is
    // still fully pending and a compliant resubmission settles it.
    const views = await rig.service.answerQuestionBatch([
      { questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } },
      { questionId: 'q_2', answer: { choiceIds: ['auth'] } },
    ])
    expect(views.every((question) => question.answer !== undefined)).toBe(true)
    await expect(started.done).resolves.toMatchObject({ status: 'completed' })
    expect(rig.service.get(sessionId).status).toBe('idle')
  })
})
