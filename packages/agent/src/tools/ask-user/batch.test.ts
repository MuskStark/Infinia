import { describe, expect, it } from 'vitest'
import type { Event, QuestionAnswer } from '@infinia/v2-protocol'
import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'

import { QuestionBrokerService } from '../../questions/broker.js'
import type { AskQuestionSpec, QuestionAskResult } from '../../questions/broker.js'
import { PermissionBrokerService } from '../../permission/index.js'
import { runToolCall } from '../runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps } from '../runner.js'
import { ToolRegistry } from '../registry.js'
import type { ToolContext, ToolQuestionBroker, ToolResult } from '../types.js'
import { AskUserInputSchema, createAskUserTool } from './index.js'

/**
 * ask-user batch contract tests (builtin.md §ask-user 〔2026-12-04 补〕, S-15
 * R42; design reference: ZCode tool/06-ask-user-question.md): the batch input
 * shape (1–4 questions, mixed shapes and long headers rejected), the shared
 * group execution (groupId/index/total, one timeout, cancel-all, skipped
 * answers) and the `Q<n>/A` result blocks plus the structured answers output.
 * The flat single-question shape keeps its own tests in `index.test.ts`.
 */

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')

/** Records every spec and lets the test settle each ask by its ask order. */
class FakeBatchBroker implements ToolQuestionBroker {
  readonly specs: AskQuestionSpec[] = []
  private readonly settles = new Map<number, (result: QuestionAskResult) => void>()

  ask(spec: AskQuestionSpec): Promise<QuestionAskResult> {
    this.specs.push(spec)
    const slot = this.specs.length
    return new Promise<QuestionAskResult>((resolve) => {
      this.settles.set(slot, resolve)
    })
  }

  answer(slot: number, answer: QuestionAnswer): void {
    this.settle(slot, { status: 'answered', answer })
  }

  skip(slot: number): void {
    this.settle(slot, { status: 'skipped' })
  }

  timeoutAll(): void {
    this.settleEvery({ status: 'timeout' })
  }

  cancelAll(): void {
    this.settleEvery({ status: 'cancelled' })
  }

  private settle(slot: number, outcome: QuestionAskResult['outcome']): void {
    const resolve = this.settles.get(slot)
    if (resolve === undefined) return
    this.settles.delete(slot)
    resolve({ outcome, events: [] })
  }

  private settleEvery(outcome: QuestionAskResult['outcome']): void {
    for (const resolve of [...this.settles.values()]) resolve({ outcome, events: [] })
    this.settles.clear()
  }
}

function context(broker: ToolQuestionBroker, callId = 'c_1'): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId,
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    questions: broker,
  }
}

const TWO = {
  questions: [
    { question: '用哪种数据库?', options: ['SQLite', 'PostgreSQL'] },
    { question: '启用哪些模块?', options: ['auth', 'sync'], multiple: true },
  ],
}

describe('ask-user batch schema (INVALID_INPUT rules, builtin.md 2026-12-04)', () => {
  it('accepts 1, 2 and 4 question batches', () => {
    expect(AskUserInputSchema.safeParse({ questions: [{ question: 'q?', options: ['a', 'b'] }] }).success).toBe(true)
    expect(AskUserInputSchema.safeParse(TWO).success).toBe(true)
    expect(
      AskUserInputSchema.safeParse({
        questions: [1, 2, 3, 4].map((n) => ({ question: `问题${String(n)}?`, options: ['a', 'b'] })),
      }).success,
    ).toBe(true)
  })

  it('rejects 5 questions, an empty batch and a mixed shape', () => {
    expect(
      AskUserInputSchema.safeParse({
        questions: [1, 2, 3, 4, 5].map((n) => ({ question: `问题${String(n)}?`, options: ['a', 'b'] })),
      }).success,
    ).toBe(false)
    expect(AskUserInputSchema.safeParse({ questions: [] }).success).toBe(false)
    expect(
      AskUserInputSchema.safeParse({
        question: '用哪种数据库?',
        choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
        questions: TWO.questions,
      }).success,
    ).toBe(false)
  })

  it('rejects a header over 12 characters, duplicate options and options without allowFreeText', () => {
    expect(
      AskUserInputSchema.safeParse({ questions: [{ question: 'q?', options: ['a', 'b'], header: '这是一个超过十二字符的头部' }] })
        .success,
    ).toBe(false)
    expect(AskUserInputSchema.safeParse({ questions: [{ question: 'q?', options: ['a', 'a'] }] }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ questions: [{ question: 'q?' }] }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ questions: [{ question: 'q?', allowFreeText: true }] }).success).toBe(true)
  })

  it('the flat shape still parses against the combined schema', () => {
    expect(
      AskUserInputSchema.safeParse({ question: 'q?', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] })
        .success,
    ).toBe(true)
  })

  // Card V-F: batch `options` stay plain strings this pass — a batch item has
  // no per-option description (strictObject rejects the field), and the flat
  // shape keeps carrying them (builtin.md §ask-user 〔2026-12-15 补〕).
  it('a batch item carries no choice descriptions; the flat shape keeps them', () => {
    expect(AskUserInputSchema.safeParse({ questions: [{ question: 'q?', options: ['a'], description: 'x' }] }).success).toBe(false)
    expect(
      AskUserInputSchema.safeParse({ question: 'q?', choices: [{ id: 'a', label: 'A', description: '补充说明' }] }).success,
    ).toBe(true)
  })
})

describe('ask-user batch execute (group semantics)', () => {
  it('passes one spec per item sharing groupId=callId with index/total and id=label choices', async () => {
    const broker = new FakeBatchBroker()
    const pending = createAskUserTool().execute(TWO, context(broker))
    expect(broker.specs).toEqual([
      {
        text: '用哪种数据库?',
        choices: [
          { id: 'SQLite', label: 'SQLite' },
          { id: 'PostgreSQL', label: 'PostgreSQL' },
        ],
        cardinality: 'single',
        allowFreeText: false,
        groupId: 'c_1',
        index: 1,
        total: 2,
      },
      {
        text: '启用哪些模块?',
        choices: [
          { id: 'auth', label: 'auth' },
          { id: 'sync', label: 'sync' },
        ],
        cardinality: 'multiple',
        allowFreeText: false,
        groupId: 'c_1',
        index: 2,
        total: 2,
      },
    ])
    broker.answer(1, { choiceIds: ['PostgreSQL'] })
    broker.answer(2, { choiceIds: ['auth'] })
    const result: ToolResult = await pending
    expect(result.ok).toBe(true)
  })

  it('renders one Q/A block per question and carries header/allowFreeText through', async () => {
    const broker = new FakeBatchBroker()
    const input = {
      questions: [
        { question: '用哪种语言?', options: ['TypeScript', 'Rust'], header: '语言' },
        { question: '项目叫什么名字?', allowFreeText: true },
      ],
    }
    const pending = createAskUserTool().execute(input, context(broker))
    expect(broker.specs[0]?.header).toBe('语言')
    expect(broker.specs[1]).toMatchObject({ text: '项目叫什么名字?', choices: [], allowFreeText: true })
    broker.answer(1, { choiceIds: ['TypeScript'] })
    broker.answer(2, { choiceIds: [], text: 'Infinia' })
    const result: ToolResult = await pending
    expect(result).toEqual({
      ok: true,
      output: {
        text: 'Q1: 用哪种语言?\nA: TypeScript\n\nQ2: 项目叫什么名字?\nA: Infinia',
        answers: [
          { question: '用哪种语言?', answer: { choiceIds: ['TypeScript'] }, skipped: false },
          { question: '项目叫什么名字?', answer: { choiceIds: [], text: 'Infinia' }, skipped: false },
        ],
      },
    })
  })

  it('unanswered items of a submitted card come back as answer:null, skipped:true', async () => {
    const broker = new FakeBatchBroker()
    const pending = createAskUserTool().execute(TWO, context(broker))
    broker.answer(1, { choiceIds: ['SQLite'] })
    broker.skip(2)
    const result: ToolResult = await pending
    expect(result).toEqual({
      ok: true,
      output: {
        text: 'Q1: 用哪种数据库?\nA: SQLite\n\nQ2: 启用哪些模块?\nA: (skipped)',
        answers: [
          { question: '用哪种数据库?', answer: { choiceIds: ['SQLite'] }, skipped: false },
          { question: '启用哪些模块?', answer: null, skipped: true },
        ],
      },
    })
  })

  it('a group timeout fails QUESTION_TIMEOUT and a group cancel fails CANCELLED', async () => {
    const timeoutBroker = new FakeBatchBroker()
    const timingOut = createAskUserTool().execute(TWO, context(timeoutBroker))
    timeoutBroker.answer(1, { choiceIds: ['SQLite'] })
    timeoutBroker.timeoutAll()
    expect(await timingOut).toMatchObject({ ok: false, error: { code: 'QUESTION_TIMEOUT' } })

    const cancelBroker = new FakeBatchBroker()
    const cancelling = createAskUserTool().execute(TWO, context(cancelBroker))
    cancelBroker.cancelAll()
    expect(await cancelling).toMatchObject({ ok: false, error: { code: 'CANCELLED' } })
  })
})

describe('ask-user batch through the runner seam (question.asked frames, S-15 R42)', () => {
  it('emits one question.asked per item sharing the groupId and completes on the batch submission', async () => {
    const clock = new FakeClock(EPOCH)
    const broker = new QuestionBrokerService({ clock })
    const registry = new ToolRegistry()
    registry.register(createAskUserTool())
    const events: Event[] = []
    let next = 1
    const deps: ToolRunnerDeps = {
      registry,
      broker: new PermissionBrokerService({ clock, broker: new FakePermissionBroker(clock) }),
      clock,
      nextSeq: () => next++,
      sandbox: 'workspace-write',
      policy: 'on-request',
      rules: [],
      ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
      questions: broker,
      emit: (event) => events.push(event),
    }
    const base: ToolRunBase = {
      sessionId: 's_1',
      turnId: 't_1',
      workspaceRoot: '/tmp/ws',
      grantedPaths: [],
      signal: new AbortController().signal,
      log: new FakeLogger(),
    }
    const request: ToolCallRequest = {
      callId: 'c_7',
      tool: 'ask-user',
      argumentsText: JSON.stringify(TWO),
    }
    const run = runToolCall(request, base, deps)
    const asked = events.filter((event) => event.type === 'question.asked')
    expect(asked).toHaveLength(2)
    const payloads = asked.map((event) => (event.type === 'question.asked' ? event.payload : null))
    expect(payloads[0]).toMatchObject({ id: 'q_1', groupId: 'c_7', index: 1, total: 2 })
    expect(payloads[1]).toMatchObject({ id: 'q_2', groupId: 'c_7', index: 2, total: 2 })
    // The card submission arrives as one batch call: q_1 answered, q_2 skipped.
    // The answered frame comes back for the session service to append and
    // publish — the same hand-off the single-question answer() uses.
    const resolution = broker.answerBatch([
      { questionId: 'q_1', answer: { choiceIds: ['PostgreSQL'] } },
      { questionId: 'q_2' },
    ])
    for (const event of resolution.events) events.push(event)
    const outcome = await run
    expect(outcome.result).toEqual({
      ok: true,
      output: {
        text: 'Q1: 用哪种数据库?\nA: PostgreSQL\n\nQ2: 启用哪些模块?\nA: (skipped)',
        answers: [
          { question: '用哪种数据库?', answer: { choiceIds: ['PostgreSQL'] }, skipped: false },
          { question: '启用哪些模块?', answer: null, skipped: true },
        ],
      },
    })
    const completed = events.find((event) => event.type === 'tool.call.completed')
    expect(completed).toBeDefined()
    const summary = completed !== undefined && completed.type === 'tool.call.completed' ? completed.payload.summary : ''
    expect(summary).toBe('asked user 2 questions (1 answered, 1 skipped)')
    expect(events.some((event) => event.type === 'question.answered')).toBe(true)
  })
})
