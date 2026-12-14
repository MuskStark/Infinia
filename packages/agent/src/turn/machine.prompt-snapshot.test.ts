import { describe, expect, it } from 'vitest'

import type { ChatMessage, ChatRequest } from '@infinia/v2-protocol'

import { createTestMachine } from './testing.js'
import type { ScriptedStream } from './testing.js'
import { TURN_TEST_EPOCH } from './testing.js'

/**
 * The per-runtime system prompt snapshot (S-01 R33, 〔2026-12-04 补〕; design
 * reference: ZCode `loop/prompt-snapshot.md`, `loop/system-prompt-contract.md`):
 * the injected provider renders once per runtime and every later request —
 * across turns — reuses those exact bytes, so provider prompt caches keep
 * matching the request prefix. Re-renders happen only after a successful
 * compaction (once, then frozen again), on a resolved model-id change, or
 * when the runtime is rebuilt. A null/'' render freezes the
 * no-system-message shape; the summary request never carries a system message.
 */

const T0 = TURN_TEST_EPOCH

const SUMMARY = [
  '## Goal',
  '- g',
  '## Decisions',
  '- d',
  '## Facts',
  '- f',
  '## Open items',
  '- o',
].join('\n')

function toolRound(callId: string, startAt: number): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  }
}

function plainScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

function summaryScript(): ScriptedStream {
  return {
    steps: [
      { event: { type: 'text.delta', delta: SUMMARY } },
      { event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

/** Provider handing out queued values in order and recording every call. */
function scriptedProvider(...values: string[]): { provider: () => string; callCount: () => number } {
  const queue = [...values]
  let calls = 0
  return {
    provider: () => {
      calls += 1
      return queue.shift() ?? `unexpected-call-${String(calls)}`
    },
    callCount: () => calls,
  }
}

/** The system message text of a recorded request, or undefined when absent. */
function systemTextOf(request: ChatRequest | undefined): string | undefined {
  const system = request?.messages.find((message) => message.role === 'system')
  const part = system?.content[0]
  return part?.type === 'text' ? part.text : undefined
}

/** E15/E33 fixture: six 35-CJK-code-point messages force the first checkpoint to compact. */
function seededHeavyHistory(): ChatMessage[] {
  const seeded: ChatMessage[] = []
  for (let index = 0; index < 3; index += 1) {
    seeded.push({ role: 'user', content: [{ type: 'text', text: `问题${String(index)}${'汉'.repeat(30)}` }] })
    seeded.push({ role: 'assistant', content: [{ type: 'text', text: `回答${String(index)}${'汉'.repeat(30)}` }] })
  }
  return seeded
}

describe('system prompt snapshot (S-01 R33, E32–E36)', () => {
  it('E32: two rounds in one turn both send v1 and the provider was called once', async () => {
    const p = scriptedProvider('v1', 'v2')
    const rig = createTestMachine({
      systemPrompt: p.provider,
      scripts: [toolRound('c_1', T0 + 100), plainScript(T0 + 200)],
    })
    const outcome = await rig.machine.start({ text: '两轮' })
    expect(outcome.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBe('v1')
    expect(systemTextOf(rig.chat.requests[1])).toBe('v1')
    expect(p.callCount()).toBe(1)
  })

  it('E33: after a compaction the next requests send the re-rendered value once, then freeze again', async () => {
    const p = scriptedProvider('v1', 'v2', 'v3')
    // Turn 1 runs on a roomy window (renders v1, no compaction); turn 2 flips
    // the window so its first checkpoint compacts before any round request.
    let resolves = 0
    const rig = createTestMachine({
      systemPrompt: p.provider,
      scripts: [plainScript(T0 + 100), summaryScript(), toolRound('c_1', T0 + 200), plainScript(T0 + 300)],
      resolveModel: () => {
        resolves += 1
        return resolves === 1
          ? { modelId: 'm1', contextWindow: 200000 }
          : { modelId: 'm1', contextWindow: 1000, maxOutput: 500 }
      },
      initialHistory: seededHeavyHistory(),
    })
    const first = await rig.machine.start({ text: '第一问' })
    expect(first.status).toBe('completed')
    const second = await rig.machine.start({ text: '检查压缩' })
    expect(second.status).toBe('completed')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(1)
    // Request 0 (turn 1) froze v1; request 1 is the summary request: no system
    // message, no tools (S-05 R6).
    expect(systemTextOf(rig.chat.requests[0])).toBe('v1')
    expect(rig.chat.requests[1]?.tools).toBeUndefined()
    expect(systemTextOf(rig.chat.requests[1])).toBeUndefined()
    // The re-render happened exactly once for the post-compaction requests.
    expect(systemTextOf(rig.chat.requests[2])).toBe('v2')
    expect(systemTextOf(rig.chat.requests[3])).toBe('v2')
    expect(p.callCount()).toBe(2)
  })

  it('E34: a provider returning null sends no system message and freezes that shape', async () => {
    let calls = 0
    const rig = createTestMachine({
      systemPrompt: () => {
        calls += 1
        return null
      },
      scripts: [toolRound('c_1', T0 + 100), plainScript(T0 + 200)],
    })
    const outcome = await rig.machine.start({ text: '两轮' })
    expect(outcome.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBeUndefined()
    expect(systemTextOf(rig.chat.requests[1])).toBeUndefined()
    expect(calls).toBe(1)
  })

  it('E34: an empty-string render behaves the same (no system message)', async () => {
    let calls = 0
    const rig = createTestMachine({
      systemPrompt: () => {
        calls += 1
        return ''
      },
      scripts: [toolRound('c_1', T0 + 100), plainScript(T0 + 200)],
    })
    const outcome = await rig.machine.start({ text: '两轮' })
    expect(outcome.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBeUndefined()
    expect(systemTextOf(rig.chat.requests[1])).toBeUndefined()
    expect(calls).toBe(1)
  })

  it('E35: a later turn in the same runtime keeps the frozen bytes and never re-calls', async () => {
    const p = scriptedProvider('v1', 'v2')
    const rig = createTestMachine({
      systemPrompt: p.provider,
      scripts: [plainScript(T0 + 100), plainScript(T0 + 200)],
    })
    const first = await rig.machine.start({ text: '第一问' })
    expect(first.status).toBe('completed')
    const second = await rig.machine.start({ text: '第二问' })
    expect(second.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBe('v1')
    expect(systemTextOf(rig.chat.requests[1])).toBe('v1')
    expect(p.callCount()).toBe(1)
  })

  it('E36: a resolved model change re-renders once and freezes again', async () => {
    const p = scriptedProvider('v1', 'v2', 'v3')
    let resolves = 0
    const rig = createTestMachine({
      systemPrompt: p.provider,
      scripts: [plainScript(T0 + 100), toolRound('c_1', T0 + 200), plainScript(T0 + 300)],
      resolveModel: () => {
        resolves += 1
        return resolves === 1
          ? { modelId: 'm1', contextWindow: 200000 }
          : { modelId: 'm2', contextWindow: 200000 }
      },
    })
    const first = await rig.machine.start({ text: '第一问' })
    expect(first.status).toBe('completed')
    const second = await rig.machine.start({ text: '第二问' })
    expect(second.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBe('v1')
    expect(systemTextOf(rig.chat.requests[1])).toBe('v2')
    expect(systemTextOf(rig.chat.requests[2])).toBe('v2')
    expect(p.callCount()).toBe(2)
  })

  it('no provider at all: requests carry no system message (unchanged)', async () => {
    const rig = createTestMachine({
      scripts: [plainScript(T0 + 100)],
    })
    const outcome = await rig.machine.start({ text: '一问' })
    expect(outcome.status).toBe('completed')
    expect(systemTextOf(rig.chat.requests[0])).toBeUndefined()
  })
})
