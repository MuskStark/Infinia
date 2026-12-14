import { describe, expect, it } from 'vitest'

import { createAskUserTool, noopLogger, ScriptedChatPort, SkillService, ToolRegistry, waitFor } from '@infinia/v2-agent'
import { FakeClock, FakeFsPort } from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'
import { createSqliteStore } from '@infinia/v2-adapters'
import { InMemoryEventBus } from '@infinia/v2-server'

import { questionFacet } from './routes.js'
import { wireAgentServices } from './services.js'

/**
 * Host composition of the R42 batch answers (S-15 R42, specs/session R24, card
 * C25): the `questionFacet` wired over the REAL `SessionService` implements the
 * optional `answerBatch` seam — one submission settles a whole ask-user card,
 * the answered `question.answered` frame enters the session log and fans out
 * on the bus, and the returned views align with the request order (the server
 * route test `approvals.test.ts` E38 already covers the HTTP layer through a
 * fake facet).
 */

const T0_MS = Date.parse('2026-12-02T08:00:00.000Z')

function askUserCardWiring(chat: ScriptedChatPort, bus: InMemoryEventBus) {
  const registry = new ToolRegistry()
  registry.register(createAskUserTool())
  return wireAgentServices({
    store: createSqliteStore(':memory:'),
    chat,
    bus,
    workspaceRoot: null,
    execEnv: {},
    skills: new SkillService({ fs: new FakeFsPort(), logger: noopLogger, dataDir: 'data-dir', builtinRoot: null }),
    logger: noopLogger,
    registry,
  })
}

function cardAskScript(): Parameters<ScriptedChatPort['enqueue']>[0] {
  return {
    steps: [
      { event: { type: 'tool_call.begin', callId: 'c_1', name: 'ask-user' } },
      {
        event: {
          type: 'tool_call.delta',
          callId: 'c_1',
          argumentsDelta: JSON.stringify({
            questions: [
              { question: '用哪种数据库?', options: ['SQLite', 'PostgreSQL'] },
              { question: '启用哪些模块?', options: ['auth', 'sync'], multiple: true },
            ],
          }),
        },
      },
      { event: { type: 'tool_call.end', callId: 'c_1' } },
      { event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

describe('questionFacet.answerBatch over the composed session stack (R42/E38)', () => {
  it('settles an ask-user card: answered frame appended+published, views aligned with the request', async () => {
    const chat = new ScriptedChatPort(new FakeClock(T0_MS), [
      cardAskScript(),
      { steps: [{ event: { type: 'text.delta', delta: '都选好了。' } }, { event: { type: 'finish', reason: 'stop' } }] },
    ])
    const bus = new InMemoryEventBus()
    const published: Event[] = []
    bus.subscribe((event) => {
      published.push(event)
    })
    const wired = askUserCardWiring(chat, bus)

    const created = await wired.sessions.createSession()
    const sessionId = created.id
    await wired.sessions.update(sessionId, { model: 'test-model' })
    const started = await wired.sessions.startTurn(sessionId, { text: '问我' })
    await waitFor(() => wired.sessions.get(sessionId).pendingQuestion !== null)

    const facet = questionFacet({ sessions: wired.sessions })
    // The seam member is optional on the server deps type; this composition
    // must wire it — the batch route degrades without it (helpers.ts R42).
    const answerBatch = facet.answerBatch
    if (answerBatch === undefined) throw new Error('questionFacet must wire answerBatch (S-15 R42)')
    const views = await answerBatch([
      { questionId: 'q_1', choiceIds: ['PostgreSQL'] },
      { questionId: 'q_2', skipped: true },
    ])
    expect(views).toHaveLength(2)
    expect(views[0]).toMatchObject({ id: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
    expect(views[1]?.id).toBe('q_2')
    expect(views[1]?.answer).toBeUndefined()

    await expect(started.done).resolves.toMatchObject({ status: 'completed' })
    // C34 (supersedes the single-frame wording): the skipped item closes with
    // its own `{questionId, skipped:true}` frame after the answer frame.
    const answered = published.filter((event) => event.type === 'question.answered')
    expect(answered).toHaveLength(2)
    expect(answered[0]?.payload).toEqual({ questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
    expect(answered[1]?.payload).toEqual({ questionId: 'q_2', skipped: true })
    // The frames reached the log: the session fold carries the answer and the skip.
    const questions = wired.sessions.get(sessionId).questions
    expect(questions.find((question) => question.id === 'q_1')?.answer).toEqual({
      choiceIds: ['PostgreSQL'],
    })
    expect(questions.find((question) => question.id === 'q_2')).toMatchObject({ skipped: true })
    expect(questions.find((question) => question.id === 'q_2')?.answer).toBeUndefined()
    expect(wired.sessions.get(sessionId).status).toBe('idle')
  })
})
