import { describe, expect, it } from 'vitest'
import type { Event } from '@infinia/v2-protocol'

import { QuestionBrokerService } from '../../questions/broker.js'
import { runToolCall } from '../runner.js'
import type { ToolCallRequest, ToolRunBase, ToolRunnerDeps } from '../runner.js'
import { ToolRegistry } from '../registry.js'
import type { ToolContext, ToolQuestionBroker, ToolResult } from '../types.js'
import { FakeClock, FakeExecPort, FakeFsPort, FakeHttpPort, FakeLogger, FakePermissionBroker, FakeStorePort } from '@infinia/v2-protocol'
import { PermissionBrokerService } from '../../permission/index.js'
import type { AskQuestionSpec, QuestionAskResult } from '../../questions/broker.js'
import { createAskUserTool, AskUserInputSchema } from './index.js'

/**
 * ask-user tool contract tests (builtin.md §ask-user 〔2026-12-03 补〕): the
 * three answer shapes, the invalid-input rules, the no-broker / timeout /
 * cancel paths, and the runner seam that carries `question.asked` frames.
 */

const EPOCH = Date.parse('2026-12-02T08:00:00.000Z')

/** Records the spec and lets the test settle the ask with a chosen outcome. */
class FakeQuestionBroker implements ToolQuestionBroker {
  readonly specs: AskQuestionSpec[] = []
  private settle: ((result: QuestionAskResult) => void) | null = null

  ask(spec: AskQuestionSpec): Promise<QuestionAskResult> {
    this.specs.push(spec)
    return new Promise<QuestionAskResult>((resolve) => {
      this.settle = resolve
    })
  }

  answer(choiceIds: string[], text?: string): void {
    const answer = text === undefined ? { choiceIds } : { choiceIds, text }
    this.settle?.({ outcome: { status: 'answered', answer }, events: [] })
    this.settle = null
  }

  timeout(): void {
    this.settle?.({ outcome: { status: 'timeout' }, events: [] })
    this.settle = null
  }

  cancel(): void {
    this.settle?.({ outcome: { status: 'cancelled' }, events: [] })
    this.settle = null
  }
}

function context(broker: ToolQuestionBroker | undefined): ToolContext {
  return {
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    workspaceRoot: '/tmp/ws',
    grantedPaths: [],
    signal: new AbortController().signal,
    log: new FakeLogger(),
    ports: { fs: new FakeFsPort(), exec: new FakeExecPort(), http: new FakeHttpPort(), store: new FakeStorePort() },
    ...(broker === undefined ? {} : { questions: broker }),
  }
}

const SINGLE = {
  question: '用哪种数据库?',
  choices: [
    { id: 'sqlite', label: 'SQLite' },
    { id: 'postgres', label: 'PostgreSQL' },
  ],
}

describe('ask-user schema (INVALID_INPUT rules)', () => {
  it('accepts choices-only, multiple and free-text inputs', () => {
    expect(AskUserInputSchema.safeParse(SINGLE).success).toBe(true)
    expect(AskUserInputSchema.safeParse({ ...SINGLE, cardinality: 'multiple' }).success).toBe(true)
    expect(AskUserInputSchema.safeParse({ question: '项目叫什么名字?', allowFreeText: true }).success).toBe(true)
  })

  it('choices absent or empty without allowFreeText is invalid', () => {
    expect(AskUserInputSchema.safeParse({ question: '继续?' }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ question: '继续?', choices: [] }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ question: '继续?', choices: [], allowFreeText: false }).success).toBe(false)
  })

  it('duplicate choice ids are invalid', () => {
    expect(
      AskUserInputSchema.safeParse({ question: 'q', choices: [{ id: 'a', label: 'A' }, { id: 'a', label: 'A2' }] })
        .success,
    ).toBe(false)
  })

  // 〔2026-12-15 补 · card V-F〕builtin.md §ask-user example: the optional
  // 1–500 char choice description rides the input; its absence stays legal.
  it('accepts the described-choice example and enforces the 1–500 description bounds', () => {
    const described = {
      question: '用哪种数据库?',
      choices: [
        { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
        { id: 'postgres', label: 'PostgreSQL' },
      ],
    }
    expect(AskUserInputSchema.safeParse(described).success).toBe(true)
    expect(AskUserInputSchema.safeParse({ ...described, choices: [{ id: 'a', label: 'A', description: 'x'.repeat(500) }] }).success).toBe(true)
    expect(AskUserInputSchema.safeParse({ ...described, choices: [{ id: 'a', label: 'A', description: '' }] }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ ...described, choices: [{ id: 'a', label: 'A', description: 'x'.repeat(501) }] }).success).toBe(false)
    expect(AskUserInputSchema.safeParse({ ...described, choices: [{ id: 'a', label: 'A', hint: 'x' }] }).success).toBe(false)
  })

  it('resolveAskUserInput carries choice descriptions through to the broker spec (card V-F)', () => {
    const broker = new FakeQuestionBroker()
    void createAskUserTool().execute(
      {
        question: '用哪种数据库?',
        choices: [
          { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
          { id: 'postgres', label: 'PostgreSQL' },
        ],
      },
      context(broker),
    )
    expect(broker.specs[0]?.choices).toEqual([
      { id: 'sqlite', label: 'SQLite', description: '零配置的单文件数据库' },
      { id: 'postgres', label: 'PostgreSQL' },
    ])
  })
})

describe('ask-user execute (three answer shapes)', () => {
  it('single choice: forwards the spec and returns {answer:{choiceIds}}', async () => {
    const broker = new FakeQuestionBroker()
    const pending = createAskUserTool().execute(SINGLE, context(broker))
    expect(broker.specs).toEqual([
      { text: SINGLE.question, choices: SINGLE.choices, cardinality: 'single', allowFreeText: false },
    ])
    broker.answer(['postgres'])
    const result: ToolResult = await pending
    expect(result).toEqual({ ok: true, output: { answer: { choiceIds: ['postgres'] } } })
  })

  it('multiple choice: keeps cardinality and the full id list', async () => {
    const broker = new FakeQuestionBroker()
    const input = { question: '启用哪些模块?', choices: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], cardinality: 'multiple' as const }
    const pending = createAskUserTool().execute(input, context(broker))
    expect(broker.specs[0]?.cardinality).toBe('multiple')
    broker.answer(['a', 'b'])
    const result: ToolResult = await pending
    expect(result).toEqual({ ok: true, output: { answer: { choiceIds: ['a', 'b'] } } })
  })

  it('free text: empty choices with allowFreeText, answer carries the text', async () => {
    const broker = new FakeQuestionBroker()
    const pending = createAskUserTool().execute({ question: '项目叫什么名字?', allowFreeText: true }, context(broker))
    expect(broker.specs[0]).toEqual({
      text: '项目叫什么名字?',
      choices: [],
      cardinality: 'single',
      allowFreeText: true,
    })
    broker.answer([], 'Infinia')
    const result: ToolResult = await pending
    expect(result).toEqual({ ok: true, output: { answer: { choiceIds: [], text: 'Infinia' } } })
  })
})

describe('ask-user failure paths', () => {
  it('without a wired broker the tool fails QUESTION_UNAVAILABLE', async () => {
    const result = await createAskUserTool().execute(SINGLE, context(undefined))
    expect(result).toMatchObject({ ok: false, error: { code: 'QUESTION_UNAVAILABLE' } })
  })

  it('a timeout outcome fails QUESTION_TIMEOUT', async () => {
    const broker = new FakeQuestionBroker()
    const pending = createAskUserTool().execute(SINGLE, context(broker))
    broker.timeout()
    const result: ToolResult = await pending
    expect(result).toMatchObject({ ok: false, error: { code: 'QUESTION_TIMEOUT' } })
  })

  it('a cancelled outcome fails CANCELLED', async () => {
    const broker = new FakeQuestionBroker()
    const pending = createAskUserTool().execute(SINGLE, context(broker))
    broker.cancel()
    const result: ToolResult = await pending
    expect(result).toMatchObject({ ok: false, error: { code: 'CANCELLED' } })
  })
})

describe('ask-user through the runner seam (question.asked frames)', () => {
  it('runToolCall emits question.asked through its event channel and returns the answer', async () => {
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
      callId: 'c_1',
      tool: 'ask-user',
      argumentsText: JSON.stringify(SINGLE),
    }
    const run = runToolCall(request, base, deps)
    const asked = events.find((event) => event.type === 'question.asked')
    expect(asked).toMatchObject({
      sessionId: 's_1',
      turnId: 't_1',
      type: 'question.asked',
      payload: {
        id: 'q_1',
        sessionId: 's_1',
        turnId: 't_1',
        text: SINGLE.question,
        choices: SINGLE.choices,
        cardinality: 'single',
        allowFreeText: false,
      },
    })
    broker.answer('q_1', { choiceIds: ['postgres'] })
    const outcome = await run
    expect(outcome.result).toEqual({ ok: true, output: { answer: { choiceIds: ['postgres'] } } })
    expect(events.some((event) => event.type === 'tool.call.completed')).toBe(true)
    expect(events.some((event) => event.type === 'question.answered')).toBe(false)
  })
})
