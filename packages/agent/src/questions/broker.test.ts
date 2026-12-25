import { describe, expect, it } from 'vitest'

import { FakeClock, FakeLogger } from '@infinia/v2-protocol'
import type { Event, QuestionAnswer } from '@infinia/v2-protocol'

import { DEFAULT_QUESTION_TIMEOUT_MS, QuestionBrokerService } from './broker.js'
import type { AskQuestionSpec, QuestionAskContext } from './broker.js'

/**
 * QuestionBrokerService unit tests (builtin.md §ask-user 〔2026-12-03 补〕,
 * S-15 R14/R15): pending table, asked/answered frames, answer validation,
 * timeout, cancellation and cleanup.
 */

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')

function spec(overrides?: Partial<AskQuestionSpec>): AskQuestionSpec {
  return {
    text: '用哪种数据库?',
    choices: [
      { id: 'sqlite', label: 'SQLite' },
      { id: 'postgres', label: 'PostgreSQL' },
    ],
    cardinality: 'single',
    allowFreeText: false,
    ...overrides,
  }
}

function context(overrides?: Partial<QuestionAskContext>): QuestionAskContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    nextSeq: (() => {
      let next = 5
      return () => {
        const value = next
        next += 1
        return value
      }
    })(),
    ...overrides,
  }
}

function harness(timeoutMs?: number) {
  const clock = new FakeClock(EPOCH)
  const logger = new FakeLogger()
  const service = new QuestionBrokerService({
    clock,
    logger,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })
  return { clock, logger, service }
}

function frame(seq: number, ts: string, type: Event['type'], payload: unknown): Event {
  return { seq, ts, sessionId: 's_1', turnId: 't_1', type, payload } as Event
}

describe('QuestionBrokerService.ask (S-15 R14)', () => {
  it('registers the pending question and emits the asked frame with the Question resource', async () => {
    const { service } = harness()
    const emitted: Event[] = []
    const pending = service.ask(spec(), { ...context(), emit: (event) => emitted.push(event) })
    expect(service.pendingQuestionIds()).toEqual(['q_1'])
    expect(emitted).toEqual([
      frame(5, '2026-12-02T08:00:00.000Z', 'question.asked', {
        id: 'q_1',
        sessionId: 's_1',
        turnId: 't_1',
        text: '用哪种数据库?',
        choices: [
          { id: 'sqlite', label: 'SQLite' },
          { id: 'postgres', label: 'PostgreSQL' },
        ],
        cardinality: 'single',
        allowFreeText: false,
      }),
    ])
    service.cancelTurn('t_1')
    await pending
  })

  it('free-text-only questions carry an empty choices array', async () => {
    const { service } = harness()
    const emitted: Event[] = []
    const pending = service.ask(
      spec({ text: '项目叫什么名字?', choices: [], cardinality: 'single', allowFreeText: true }),
      { ...context(), emit: (event) => emitted.push(event) },
    )
    const asked = emitted[0]
    expect(asked?.type).toBe('question.asked')
    if (asked?.type === 'question.asked') {
      expect(asked.payload.choices).toEqual([])
      expect(asked.payload.allowFreeText).toBe(true)
    }
    service.cancelTurn('t_1')
    await pending
  })
})

// Card V-F (builtin.md §ask-user 〔2026-12-15 补〕 example): choice
// descriptions ride the asked frame's resource verbatim and answering is
// unaffected — the broker copies `choices` as given.
describe('QuestionBrokerService.ask with choice descriptions (card V-F)', () => {
  it('carries choice descriptions verbatim on the asked frame and still settles the answer', async () => {
    const { service } = harness()
    const emitted: Event[] = []
    const pending = service.ask(
      spec({
        choices: [
          { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
          { id: 'postgres', label: 'PostgreSQL' },
        ],
      }),
      { ...context(), emit: (event) => emitted.push(event) },
    )
    const asked = emitted[0]
    expect(asked?.type).toBe('question.asked')
    const payload = asked?.payload as { choices: Array<{ id: string; label: string; description?: string }> }
    expect(payload.choices).toEqual([
      { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
      { id: 'postgres', label: 'PostgreSQL' },
    ])
    service.answer('q_1', { choiceIds: ['postgres'] })
    const result = await pending
    expect(result.outcome).toEqual({ status: 'answered', answer: { choiceIds: ['postgres'] } })
    expect(service.pendingQuestionIds()).toEqual([])
  })
})

describe('QuestionBrokerService.answer (S-15 R14/R15)', () => {
  it('settles the ask, returns the answered frame and the Question with answer fields', async () => {
    const { clock, service } = harness()
    clock.advance(5000)
    const emitted: Event[] = []
    const pending = service.ask(spec(), { ...context(), emit: (event) => emitted.push(event) })
    const resolution = service.answer('q_1', { choiceIds: ['postgres'] })
    const result = await pending
    expect(result.outcome).toEqual({ status: 'answered', answer: { choiceIds: ['postgres'] } })
    expect(service.pendingQuestionIds()).toEqual([])
    expect(resolution.question).toEqual({
      id: 'q_1',
      sessionId: 's_1',
      turnId: 't_1',
      text: '用哪种数据库?',
      choices: [
        { id: 'sqlite', label: 'SQLite' },
        { id: 'postgres', label: 'PostgreSQL' },
      ],
      cardinality: 'single',
      allowFreeText: false,
      answer: { choiceIds: ['postgres'] },
      answeredAt: '2026-12-02T08:00:05.000Z',
    })
    expect(resolution.events).toEqual([
      frame(6, '2026-12-02T08:00:05.000Z', 'question.answered', {
        questionId: 'q_1',
        answer: { choiceIds: ['postgres'] },
      }),
    ])
    expect(emitted).toHaveLength(1)
  })

  it('a second answer on the settled id is QUESTION_CONFLICT', async () => {
    const { service } = harness()
    const pending = service.ask(spec(), context())
    service.answer('q_1', { choiceIds: ['sqlite'] })
    await pending
    expect(() => service.answer('q_1', { choiceIds: ['postgres'] })).toThrowError(
      expect.objectContaining({ code: 'QUESTION_CONFLICT' }),
    )
  })

  it('an unknown id is QUESTION_NOT_FOUND', () => {
    const { service } = harness()
    expect(() => service.answer('q_missing', { choiceIds: ['sqlite'] })).toThrowError(
      expect.objectContaining({ code: 'QUESTION_NOT_FOUND' }),
    )
  })

  it('violating R15 is INVALID_ANSWER (subset, cardinality, free text, empty)', async () => {
    const { service } = harness()
    const pending = service.ask(spec(), context())
    const invalid: QuestionAnswer[] = [
      { choiceIds: ['mysql'] },
      { choiceIds: ['sqlite', 'postgres'] },
      { choiceIds: [], text: '随便' },
      { choiceIds: [] },
      { choiceIds: [], text: '' },
    ]
    for (const answer of invalid) {
      expect(() => service.answer('q_1', answer)).toThrowError(
        expect.objectContaining({ code: 'INVALID_ANSWER' }),
      )
    }
    service.cancelTurn('t_1')
    await pending
  })

  it('multiple cardinality accepts a subset of the choice ids', async () => {
    const { service } = harness()
    const pending = service.ask(spec({ cardinality: 'multiple' }), context())
    const resolution = service.answer('q_1', { choiceIds: ['sqlite', 'postgres'] })
    await pending
    expect(resolution.question.answer).toEqual({ choiceIds: ['sqlite', 'postgres'] })
  })
})

describe('QuestionBrokerService timeout and cancellation', () => {
  it('a lapsed deadline settles the ask as timeout and clears pending', async () => {
    const { clock, service } = harness()
    expect(DEFAULT_QUESTION_TIMEOUT_MS).toBe(1_800_000)
    const pending = service.ask(spec(), context())
    clock.advance(DEFAULT_QUESTION_TIMEOUT_MS)
    const result = await pending
    expect(result.outcome).toEqual({ status: 'timeout' })
    expect(service.pendingQuestionIds()).toEqual([])
    expect(() => service.answer('q_1', { choiceIds: ['sqlite'] })).toThrowError(
      expect.objectContaining({ code: 'QUESTION_CONFLICT' }),
    )
  })

  it('a custom timeoutMs overrides the default', async () => {
    const { clock, service } = harness(1000)
    const pending = service.ask(spec(), context())
    clock.advance(999)
    expect(service.pendingQuestionIds()).toEqual(['q_1'])
    clock.advance(1)
    const result = await pending
    expect(result.outcome).toEqual({ status: 'timeout' })
  })

  it('an aborted signal settles the ask as cancelled and cleans pending', async () => {
    const { service } = harness()
    const controller = new AbortController()
    const pending = service.ask(spec(), context({ signal: controller.signal }))
    controller.abort()
    const result = await pending
    expect(result.outcome).toEqual({ status: 'cancelled' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('a signal that is already aborted settles the ask as cancelled without throwing', async () => {
    const { service } = harness()
    const controller = new AbortController()
    controller.abort()
    const pending = service.ask(spec(), context({ signal: controller.signal }))
    expect((await pending).outcome).toEqual({ status: 'cancelled' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('cancelTurn settles every pending question of the turn and cleans up', async () => {
    const { service } = harness()
    const first = service.ask(spec(), context())
    const second = service.ask(spec({ text: '第二个问题' }), context({ turnId: 't_2' }))
    service.cancelTurn('t_1')
    const firstResult = await first
    expect(firstResult.outcome).toEqual({ status: 'cancelled' })
    expect(service.pendingQuestionIds()).toEqual(['q_2'])
    service.cancelTurn('t_2')
    const secondResult = await second
    expect(secondResult.outcome).toEqual({ status: 'cancelled' })
    expect(service.pendingQuestionIds()).toEqual([])
  })
})

// 〔2026-12-04 补〕批量提问组语义（builtin.md §ask-user 〔2026-12-04 补〕，
// S-15 R42）：组内各题共享 groupId/index/total，整组一个超时（一次计时），
// 取消回合取消全组，批量作答未覆盖的组内未决题按跳过收场（无帧）。
describe('QuestionBrokerService groups (S-15 R42, builtin.md 2026-12-04)', () => {
  function groupSpec(question: string, options: string[], overrides?: Partial<AskQuestionSpec>): AskQuestionSpec {
    return {
      text: question,
      choices: options.map((option) => ({ id: option, label: option })),
      cardinality: 'single',
      allowFreeText: false,
      groupId: 'c_1',
      ...overrides,
    }
  }

  it('the asked frame carries groupId/index/total/header and the solo shape stays unchanged', async () => {
    const { service } = harness()
    const emitted: Event[] = []
    const pending = service.ask(
      groupSpec('用哪种数据库?', ['SQLite', 'PostgreSQL'], { index: 1, total: 2, header: '数据库' }),
      { ...context(), emit: (event) => emitted.push(event) },
    )
    const asked = emitted[0]
    expect(asked?.type).toBe('question.asked')
    if (asked?.type === 'question.asked') {
      expect(asked.payload.groupId).toBe('c_1')
      expect(asked.payload.index).toBe(1)
      expect(asked.payload.total).toBe(2)
      expect(asked.payload.header).toBe('数据库')
    }
    service.cancelTurn('t_1')
    await pending
  })

  it('one timeout covers the whole group, armed once at the first ask', async () => {
    const { clock, service } = harness(1000)
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    clock.advance(999)
    expect(service.pendingQuestionIds()).toEqual(['q_1', 'q_2'])
    clock.advance(1)
    expect((await first).outcome).toEqual({ status: 'timeout' })
    expect((await second).outcome).toEqual({ status: 'timeout' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('an answered group member keeps its answer when the rest of the group times out', async () => {
    const { clock, service } = harness(1000)
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    service.answer('q_1', { choiceIds: ['a'] })
    expect((await first).outcome).toEqual({ status: 'answered', answer: { choiceIds: ['a'] } })
    clock.advance(1000)
    expect((await second).outcome).toEqual({ status: 'timeout' })
    expect(service.knows('q_1')).toBe(true)
  })

  it('cancelling the turn settles every pending group member as cancelled', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    service.cancelTurn('t_1')
    expect((await first).outcome).toEqual({ status: 'cancelled' })
    expect((await second).outcome).toEqual({ status: 'cancelled' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('answerBatch settles answered items with answer frames and skipped items with skipped frames (card C34, S-15 E44)', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['SQLite', 'PostgreSQL'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['auth', 'sync'], { index: 2, total: 2 }), context())
    const resolution = service.answerBatch([
      { questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } },
      { questionId: 'q_2' },
    ])
    expect(resolution.questions).toHaveLength(2)
    expect(resolution.questions[0]).toMatchObject({ id: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
    expect(resolution.questions[1]).toMatchObject({ id: 'q_2' })
    expect(resolution.questions[1]?.answer).toBeUndefined()
    // C34: skipped members close WITH a frame now — `{questionId, skipped:true}`,
    // no answer — so the UI stops showing "waiting" for them.
    expect(resolution.events).toHaveLength(2)
    expect(resolution.events.map((event) => event.type)).toEqual(['question.answered', 'question.answered'])
    if (resolution.events[0]?.type === 'question.answered' && resolution.events[1]?.type === 'question.answered') {
      expect(resolution.events[0].payload).toEqual({ questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } })
      expect(resolution.events[1].payload).toEqual({ questionId: 'q_2', skipped: true })
    }
    expect((await first).outcome).toEqual({ status: 'answered', answer: { choiceIds: ['PostgreSQL'] } })
    expect((await second).outcome).toEqual({ status: 'skipped' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('answerBatch settles same-group siblings the request does not cover as skipped — with skipped frames too (card C34)', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 3 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 3 }), context())
    const third = service.ask(groupSpec('问题三', ['a', 'b'], { index: 3, total: 3 }), context())
    const resolution = service.answerBatch([{ questionId: 'q_2', answer: { choiceIds: ['a'] } }])
    // The answered frame first, then the uncovered siblings' skipped frames.
    expect(resolution.events).toHaveLength(3)
    const payloadOf = (index: number): unknown =>
      resolution.events[index]?.type === 'question.answered'
        ? (resolution.events[index] as { payload: unknown }).payload
        : undefined
    expect(payloadOf(0)).toEqual({ questionId: 'q_2', answer: { choiceIds: ['a'] } })
    expect(payloadOf(1)).toEqual({ questionId: 'q_1', skipped: true })
    expect(payloadOf(2)).toEqual({ questionId: 'q_3', skipped: true })
    expect((await second).outcome).toEqual({ status: 'answered', answer: { choiceIds: ['a'] } })
    expect((await first).outcome).toEqual({ status: 'skipped' })
    expect((await third).outcome).toEqual({ status: 'skipped' })
    expect(service.pendingQuestionIds()).toEqual([])
  })

  it('answerBatch is all-or-nothing: one unknown id leaves every question pending', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    expect(() =>
      service.answerBatch([{ questionId: 'q_1', answer: { choiceIds: ['a'] } }, { questionId: 'q_missing' }]),
    ).toThrowError(expect.objectContaining({ code: 'QUESTION_NOT_FOUND' }))
    expect(service.pendingQuestionIds()).toEqual(['q_1', 'q_2'])
    service.cancelTurn('t_1')
    expect((await first).outcome).toEqual({ status: 'cancelled' })
    expect((await second).outcome).toEqual({ status: 'cancelled' })
  })

  it('answerBatch validates answers before settling anything (INVALID_ANSWER, R15)', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    expect(() =>
      service.answerBatch([
        { questionId: 'q_1', answer: { choiceIds: ['a'] } },
        { questionId: 'q_2', answer: { choiceIds: ['nope'] } },
      ]),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_ANSWER' }))
    expect(service.pendingQuestionIds()).toEqual(['q_1', 'q_2'])
    service.cancelTurn('t_1')
    expect((await first).outcome).toEqual({ status: 'cancelled' })
    expect((await second).outcome).toEqual({ status: 'cancelled' })
  })

  it('answerBatch raises QUESTION_CONFLICT for an already closed id before settling', async () => {
    const { service } = harness()
    const first = service.ask(groupSpec('问题一', ['a', 'b'], { index: 1, total: 2 }), context())
    const second = service.ask(groupSpec('问题二', ['a', 'b'], { index: 2, total: 2 }), context())
    service.answer('q_1', { choiceIds: ['a'] })
    await first
    expect(() => service.answerBatch([{ questionId: 'q_1' }, { questionId: 'q_2', answer: { choiceIds: ['a'] } }]))
      .toThrowError(expect.objectContaining({ code: 'QUESTION_CONFLICT' }))
    expect(service.pendingQuestionIds()).toEqual(['q_2'])
    service.cancelTurn('t_1')
    await second
  })
})
