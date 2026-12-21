/// <reference types="node" />

import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

import { TurnMachine } from './machine.js'
import { ScriptedChatPort, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { ToolCallOutcome, ToolCallRunContext, ToolCallRunner, TurnToolCall } from './tool-runner.js'

/**
 * R38: read-only, concurrency-safe, approval-free calls of ONE model step run
 * concurrently (max 4); everything else stays serial in call order; frames
 * publish as they happen while history results keep call order; one failed
 * parallel call does not affect its group; cancellation settles the whole
 * group with cancelled results. The fake runner records start/end order with
 * real delays so overlap is observable.
 */

/** Real (not fake-clock) sleep that settles early once the signal aborts. */
function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
  })
}

interface FakeCallConfig {
  /** The runner's scheduling judgment (concurrentSafe + read effect + plain allow). */
  parallelSafe: boolean
  /** Settle duration in ms. */
  delayMs: number
  /** The result returned when the call settles normally (default ok). */
  result?: ToolCallOutcome['result'] | undefined
}

/**
 * Ordering recorder replacing `FakeToolRunner` (whose steps are shifted per
 * call and would race under parallelism): behavior is keyed per callId,
 * start/end order is recorded, and observed concurrency is counted.
 */
class ParallelFakeRunner implements ToolCallRunner {
  readonly events: string[] = []
  readonly calls: TurnToolCall[] = []
  readonly abortedFlags = new Map<string, boolean>()
  running = 0
  peakConcurrency = 0

  constructor(private readonly configs: Map<string, FakeCallConfig>) {}

  /** R38 scheduling judgment — the runner-side facts, faked. */
  judgeParallel(call: TurnToolCall): boolean {
    return this.configs.get(call.callId)?.parallelSafe ?? false
  }

  async run(call: TurnToolCall, context: ToolCallRunContext): Promise<ToolCallOutcome> {
    const config = this.configs.get(call.callId)
    this.calls.push(call)
    this.events.push(`start:${call.callId}`)
    this.running += 1
    this.peakConcurrency = Math.max(this.peakConcurrency, this.running)
    await sleepWithAbort(config?.delayMs ?? 20, context.signal)
    this.running -= 1
    this.events.push(`end:${call.callId}`)
    if (context.signal.aborted) {
      this.abortedFlags.set(call.callId, true)
      // S-02 R11: a cancelled call settles CANCELLED (mirror of the runner).
      return { result: { ok: false, error: { code: 'CANCELLED', message: `tool "${call.name}" was cancelled` } } }
    }
    return { result: config?.result ?? { ok: true, output: `done:${call.callId}` } }
  }
}

/** One model step emitting the given calls, then the finish event. */
function stepScript(
  startAt: number,
  calls: readonly { callId: string; name: string; argumentsText: string }[],
): { startAt: number; steps: { at: number; event: ChatEvent }[] } {
  const steps: { at: number; event: ChatEvent }[] = calls.flatMap(
    (call): { at: number; event: ChatEvent }[] => [
      { at: startAt, event: { type: 'tool_call.begin', callId: call.callId, name: call.name } },
      { at: startAt, event: { type: 'tool_call.delta', callId: call.callId, argumentsDelta: call.argumentsText } },
      { at: startAt, event: { type: 'tool_call.end', callId: call.callId } },
    ],
  )
  return { startAt, steps: [...steps, { at: startAt, event: { type: 'finish', reason: 'tool_calls' } }] }
}

function finalScript(startAt: number): { startAt: number; steps: { at: number; event: ChatEvent }[] } {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

interface Rig {
  runner: ParallelFakeRunner
  chat: ScriptedChatPort
  frames: unknown[]
  machine: TurnMachine
}

function createRig(scripts: readonly { startAt: number; steps: readonly { at: number; event: ChatEvent }[] }[], configs: Map<string, FakeCallConfig>): Rig {
  const clock = new FakeClock(TURN_TEST_EPOCH)
  const chat = new ScriptedChatPort(clock, scripts)
  const runner = new ParallelFakeRunner(configs)
  const frames: unknown[] = []
  const machine = new TurnMachine({
    sessionId: 's_1',
    chat,
    clock,
    runner,
    onFrame: (frame) => {
      frames.push(frame)
    },
    resolveModel: () => ({ modelId: 'm1', contextWindow: 200000 }),
  })
  return { runner, chat, frames, machine }
}

/** Tool results across a request's messages, in order: [callId, isError, text]. */
function toolResultsOf(request: { messages: ChatRequest['messages'] }): { callId: string; isError: boolean; text: string }[] {
  const results: { callId: string; isError: boolean; text: string }[] = []
  for (const message of request.messages) {
    if (message.role !== 'tool') continue
    for (const part of message.content) {
      if (part.type === 'tool_result') {
        results.push({
          callId: part.callId,
          isError: part.isError,
          text: part.content.map((piece) => (piece.type === 'text' ? piece.text : '')).join('\n'),
        })
      }
    }
  }
  return results
}

const T0 = TURN_TEST_EPOCH

describe('read-only parallel tool execution (S-01 R38)', () => {
  it('E47: three read calls overlap and history keeps call order', async () => {
    const configs = new Map<string, FakeCallConfig>([
      ['c_1', { parallelSafe: true, delayMs: 30 }],
      ['c_2', { parallelSafe: true, delayMs: 30 }],
      ['c_3', { parallelSafe: true, delayMs: 30 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"a.ts"}' },
          { callId: 'c_2', name: 'read-file', argumentsText: '{"path":"b.ts"}' },
          { callId: 'c_3', name: 'read-file', argumentsText: '{"path":"c.ts"}' },
        ]),
        finalScript(T0 + 200),
      ],
      configs,
    )
    const outcome = await rig.machine.start({ text: '并行读三个文件' })
    expect(outcome.status).toBe('completed')

    // Overlapping execution: all three starts happen before any end.
    expect(rig.runner.events.filter((entry) => entry.startsWith('start:'))).toEqual([
      'start:c_1', 'start:c_2', 'start:c_3',
    ])
    expect(rig.runner.events.indexOf('start:c_3')).toBeGreaterThan(-1)
    expect(rig.runner.events.indexOf('end:c_1')).toBeGreaterThan(rig.runner.events.indexOf('start:c_3'))
    expect(rig.runner.peakConcurrency).toBe(3)

    // History results in call order.
    const request = rig.chat.requests[1]
    const results = toolResultsOf(request ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2', 'c_3'])
    for (const result of results) {
      expect(result.isError).toBe(false)
      expect(result.text).toBe(`done:${result.callId}`)
    }
  })

  it('E47b: six parallel-safe calls run at most 4 at a time', async () => {
    const configs = new Map<string, FakeCallConfig>()
    const calls = Array.from({ length: 6 }, (_, index) => {
      const callId = `c_${String(index + 1)}`
      configs.set(callId, { parallelSafe: true, delayMs: 25 })
      return { callId, name: 'read-file', argumentsText: `{"path":"f${String(index)}.ts"}` }
    })
    const rig = createRig([stepScript(T0 + 100, calls), finalScript(T0 + 200)], configs)
    const outcome = await rig.machine.start({ text: '并行读六个文件' })
    expect(outcome.status).toBe('completed')
    expect(rig.runner.peakConcurrency).toBe(4)
    const results = toolResultsOf(rig.chat.requests[1] ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2', 'c_3', 'c_4', 'c_5', 'c_6'])
  })

  it('E48: a serial write call starts only after the parallel read settled', async () => {
    const configs = new Map<string, FakeCallConfig>([
      ['c_1', { parallelSafe: true, delayMs: 30 }],
      ['c_2', { parallelSafe: false, delayMs: 10 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"a.ts"}' },
          { callId: 'c_2', name: 'write-file', argumentsText: '{"path":"a.ts"}' },
        ]),
        finalScript(T0 + 200),
      ],
      configs,
    )
    const outcome = await rig.machine.start({ text: '先读后写' })
    expect(outcome.status).toBe('completed')
    // The write started only after the read finished.
    expect(rig.runner.events.indexOf('start:c_2')).toBeGreaterThan(rig.runner.events.indexOf('end:c_1'))
    const results = toolResultsOf(rig.chat.requests[1] ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2'])
    expect(rig.runner.peakConcurrency).toBe(1)
  })

  it('E49: a read call judged as needing approval stays serial', async () => {
    const configs = new Map<string, FakeCallConfig>([
      // read but judged `ask` under the policy — the judge says not parallel.
      ['c_1', { parallelSafe: false, delayMs: 20 }],
      ['c_2', { parallelSafe: true, delayMs: 20 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"secret.env"}' },
          { callId: 'c_2', name: 'read-file', argumentsText: '{"path":"a.ts"}' },
        ]),
        finalScript(T0 + 200),
      ],
      configs,
    )
    const outcome = await rig.machine.start({ text: '先审后读' })
    expect(outcome.status).toBe('completed')
    // Strict serial order: c_1 settles before c_2 starts.
    expect(rig.runner.events).toEqual(['start:c_1', 'end:c_1', 'start:c_2', 'end:c_2'])
    const results = toolResultsOf(rig.chat.requests[1] ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2'])
  })

  it('E50: one failed parallel call does not affect the others', async () => {
    const configs = new Map<string, FakeCallConfig>([
      ['c_1', { parallelSafe: true, delayMs: 20 }],
      ['c_2', { parallelSafe: true, delayMs: 20, result: { ok: false, error: { code: 'INVALID_INPUT', message: 'invalid input: boom' } } }],
      ['c_3', { parallelSafe: true, delayMs: 20 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"a.ts"}' },
          { callId: 'c_2', name: 'read-file', argumentsText: '{"path":"bad"}' },
          { callId: 'c_3', name: 'read-file', argumentsText: '{"path":"c.ts"}' },
        ]),
        finalScript(T0 + 200),
      ],
      configs,
    )
    const outcome = await rig.machine.start({ text: '一个失败' })
    expect(outcome.status).toBe('completed')
    const results = toolResultsOf(rig.chat.requests[1] ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2', 'c_3'])
    expect(results[0]?.isError).toBe(false)
    expect(results[1]?.isError).toBe(true)
    expect(results[1]?.text).toContain('boom')
    expect(results[2]?.isError).toBe(false)
  })

  it('E51: cancel mid-parallel settles the whole group as cancelled results', async () => {
    const configs = new Map<string, FakeCallConfig>([
      ['c_1', { parallelSafe: true, delayMs: 200 }],
      ['c_2', { parallelSafe: true, delayMs: 200 }],
      ['c_3', { parallelSafe: true, delayMs: 200 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'read-file', argumentsText: '{"path":"a.ts"}' },
          { callId: 'c_2', name: 'read-file', argumentsText: '{"path":"b.ts"}' },
          { callId: 'c_3', name: 'read-file', argumentsText: '{"path":"c.ts"}' },
        ]),
        // Turn 2 continues from the retained working set with pure text.
        finalScript(T0 + 400),
      ],
      configs,
    )
    const cancelled = await (async (): Promise<unknown> => {
      const promise = rig.machine.start({ text: '取消试试' })
      await waitFor(() => rig.runner.calls.length === 3)
      rig.machine.cancel()
      return await promise
    })()
    expect((cancelled as { status: string }).status).toBe('cancelled')
    // All three running calls saw the abort.
    expect(rig.runner.abortedFlags.get('c_1')).toBe(true)
    expect(rig.runner.abortedFlags.get('c_2')).toBe(true)
    expect(rig.runner.abortedFlags.get('c_3')).toBe(true)
    expect(rig.chat.requests).toHaveLength(1)

    // The group's cancelled results are backfilled in call order: the next
    // turn's first request shows three paired cancelled results, no dangling
    // tool_calls.
    const outcome = await rig.machine.start({ text: '下一问' })
    expect(outcome.status).toBe('completed')
    const request = rig.chat.requests[1]
    const results = toolResultsOf(request ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2', 'c_3'])
    for (const result of results) {
      expect(result.isError).toBe(true)
    }
  })

  it('R17: cancel during a serial call leaves no dangling tool_call for the next turn', async () => {
    // The step's assistant message already carries both calls when the first
    // one runs. A cancel there must still pair every call in the working set
    // (the interrupted one and the one never started) — a tool_call without
    // its result is refused by the provider on the NEXT turn — while no
    // terminal tool frame is published (R17).
    const configs = new Map<string, FakeCallConfig>([
      ['c_1', { parallelSafe: false, delayMs: 200 }],
      ['c_2', { parallelSafe: false, delayMs: 20 }],
    ])
    const rig = createRig(
      [
        stepScript(T0 + 100, [
          { callId: 'c_1', name: 'run-command', argumentsText: '{"command":"a"}' },
          { callId: 'c_2', name: 'run-command', argumentsText: '{"command":"b"}' },
        ]),
        finalScript(T0 + 400),
      ],
      configs,
    )
    const cancelled = await (async (): Promise<unknown> => {
      const promise = rig.machine.start({ text: '取消试试' })
      await waitFor(() => rig.runner.calls.length === 1)
      rig.machine.cancel()
      return await promise
    })()
    expect((cancelled as { status: string }).status).toBe('cancelled')
    expect(rig.runner.abortedFlags.get('c_1')).toBe(true)
    expect(rig.runner.calls.map((call) => call.callId)).toEqual(['c_1'])
    const frameTypes = rig.frames.map((frame) => (frame as { type?: string }).type)
    expect(frameTypes).not.toContain('tool.call.completed')
    expect(frameTypes).not.toContain('tool.call.failed')

    const outcome = await rig.machine.start({ text: '继续' })
    expect(outcome.status).toBe('completed')
    const results = toolResultsOf(rig.chat.requests[1] ?? { messages: [] })
    expect(results.map((result) => result.callId)).toEqual(['c_1', 'c_2'])
    for (const result of results) {
      expect(result.isError).toBe(true)
    }
    expect(results[0]?.text).toContain('was cancelled')
    expect(results[1]?.text).toContain('cancelled before it started')
  })
})
