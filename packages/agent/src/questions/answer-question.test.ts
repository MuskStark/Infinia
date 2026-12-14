import { describe, expect, it } from 'vitest'

import { createAskUserTool } from '../tools/ask-user/index.js'
import { ToolRegistry } from '../tools/registry.js'
import { waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import { createRig, modelSession, ofType, T0_MS } from '../session/orchestrator-rig.js'

/**
 * SessionService.answerQuestion wiring (builtin.md §ask-user 〔2026-12-03 补〕):
 * a turn whose model calls `ask-user` parks on the pending question with the
 * session still `running`, the answer appends+publishes `question.answered`
 * and the turn continues to completion; cancellation closes the wait.
 */

function registryWithAskUser(): ToolRegistry {
  const registry = new ToolRegistry()
  registry.register(createAskUserTool())
  return registry
}

function askScript(startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId: 'c_1', name: 'ask-user' } },
      {
        at: startAt,
        event: {
          type: 'tool_call.delta',
          callId: 'c_1',
          argumentsDelta: JSON.stringify({
            question: '用哪种数据库?',
            choices: [
              { id: 'sqlite', label: 'SQLite' },
              { id: 'postgres', label: 'PostgreSQL' },
            ],
          }),
        },
      },
      { at: startAt, event: { type: 'tool_call.end', callId: 'c_1' } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

function textScript(startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: '选了 PostgreSQL。' } },
      { at: startAt, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

describe('SessionService.answerQuestion (ask-user end to end)', () => {
  it('the turn parks on pendingQuestion while running, and the answer continues it to completion', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [askScript(T0_MS + 100), textScript(T0_MS + 5000)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '问我' })

    await waitFor(() => rig.service.get(sessionId).pendingQuestion !== null)
    const parked = rig.service.get(sessionId)
    expect(parked.status).toBe('running')
    expect(parked.pendingQuestion).toMatchObject({
      id: 'q_1',
      sessionId,
      turnId: started.turnId,
      text: '用哪种数据库?',
      choices: [
        { id: 'sqlite', label: 'SQLite' },
        { id: 'postgres', label: 'PostgreSQL' },
      ],
      cardinality: 'single',
      allowFreeText: false,
    })
    expect(parked.pendingQuestion?.answer).toBeUndefined()
    expect(ofType(rig.published, 'question.asked')).toHaveLength(1)

    await expect(rig.service.answerQuestion('q_missing', { choiceIds: ['sqlite'] })).rejects.toMatchObject({
      code: 'QUESTION_NOT_FOUND',
    })

    const answered = await rig.service.answerQuestion('q_1', { choiceIds: ['postgres'] })
    expect(answered.answer).toEqual({ choiceIds: ['postgres'] })
    expect(answered.answeredAt).toBeTypeOf('string')

    const outcome = await started.done
    expect(outcome.status).toBe('completed')

    // The answered frame entered the log before the tool completed, and the
    // turn continued: the second request carries the tool_result backfill.
    const seqOf = (type: string): number => {
      const event = rig.published.find((candidate) => candidate.type === type)
      return event?.seq ?? -1
    }
    expect(seqOf('question.answered')).toBeLessThan(seqOf('tool.call.completed'))
    expect(ofType(rig.published, 'question.answered')[0]?.payload).toEqual({
      questionId: 'q_1',
      answer: { choiceIds: ['postgres'] },
    })
    const lastRequest = rig.chat.requests.at(-1)
    const lastPart = lastRequest?.messages.at(-1)?.content[0]
    expect(lastPart).toMatchObject({ type: 'tool_result', callId: 'c_1', isError: false })

    const state = rig.service.get(sessionId)
    expect(state.status).toBe('idle')
    expect(state.pendingQuestion).toBeNull()
    expect(state.questions[0]?.answer).toEqual({ choiceIds: ['postgres'] })
  })

  it('cancelling the turn while parked settles CANCELLED and clears pendingQuestion', async () => {
    const rig = await createRig({
      registry: registryWithAskUser(),
      scripts: [askScript(T0_MS + 100)],
    })
    const sessionId = await modelSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '取消我' })
    await waitFor(() => rig.service.get(sessionId).pendingQuestion !== null)

    rig.service.cancelTurn(sessionId)
    const outcome = await started.done
    expect(outcome.status).toBe('cancelled')

    const state = rig.service.get(sessionId)
    expect(state.status).toBe('idle')
    expect(state.pendingQuestion).toBeNull()
    // R17: the cancelled call gets no terminal tool.call.* frame; the turn
    // ends with turn.cancelled and no question.answered was ever produced.
    expect(ofType(rig.published, 'turn.cancelled')).toHaveLength(1)
    expect(ofType(rig.published, 'question.answered')).toHaveLength(0)
    // The pending entry was closed by cancellation: answering it now conflicts.
    await expect(rig.service.answerQuestion('q_1', { choiceIds: ['sqlite'] })).rejects.toMatchObject({
      code: 'QUESTION_CONFLICT',
    })
  })
})
