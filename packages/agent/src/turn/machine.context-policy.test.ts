import { FakeClock } from '@infinia/v2-protocol'
import type { ChatEvent, ChatMessage, ChatPort, ChatRequest } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { SUMMARY_PREFIX } from '../context/index.js'
import { DEFAULT_CONTEXT_POLICY } from '../context/policy.js'
import type { TurnFrame } from './frames.js'
import { TurnMachine } from './machine.js'
import { createTestMachine, FakeToolRunner, ScriptedChatPort, TURN_TEST_EPOCH } from './testing.js'

/**
 * The configurable context policy at the machine (specs/context R5b/R6b/R25/
 * R27, E28/E30/E32): the window compacts below the token threshold, the
 * master switch disables management entirely (including the reactive path),
 * and the compression model's port carries the summary request.
 */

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

function cjkMessage(role: 'user' | 'assistant', text: string): ChatMessage {
  return { role, content: [{ type: 'text', text }] }
}

function seededPairMessages(pairs: number): ChatMessage[] {
  const seeded: ChatMessage[] = []
  for (let index = 0; index < pairs; index += 1) {
    seeded.push(cjkMessage('user', `问题${index}${'汉'.repeat(30)}`))
    seeded.push(cjkMessage('assistant', `回答${index}${'汉'.repeat(30)}`))
  }
  return seeded
}

function stopScript(text: string): { steps: object[] } {
  return { steps: [{ event: { type: 'text.delta', delta: text } }, { event: { type: 'finish', reason: 'stop' } }] }
}

/** A recording ChatPort for the R27 compression-model assertions. */
class RecordingChatPort implements ChatPort {
  readonly requests: ChatRequest[] = []

  async *stream(request: ChatRequest, _signal: AbortSignal): AsyncIterable<ChatEvent> {
    this.requests.push(request)
    yield { type: 'text.delta', delta: SUMMARY }
    yield { type: 'finish', reason: 'stop' }
  }
}

describe('TurnMachine context policy (specs/context R5b/R6b/R25/R27)', () => {
  it('E30: a maxMessages window compacts below the token threshold, keeping 10', async () => {
    const rig = createTestMachine({
      scripts: [stopScript(SUMMARY), stopScript('收到')],
      resolveModel: () => ({
        modelId: 'm1',
        contextWindow: 200_000,
        policy: { ...DEFAULT_CONTEXT_POLICY, maxMessages: 10 },
      }),
      initialHistory: tinyMessages(10),
    })
    const outcome = await rig.machine.start({ text: '第十一条' })
    expect(outcome.status).toBe('completed')

    const compacted = rig.frames.find(
      (frame): frame is Extract<TurnFrame, { type: 'context.compacted' }> => frame.type === 'context.compacted',
    )
    expect(compacted?.payload).toEqual({ summary: SUMMARY, droppedMessages: 1 })
    // Request 0 is the summary request; request 1 (the round) carries the
    // summary plus the 10 retained messages.
    expect(rig.chat.requests[0]?.messages).toHaveLength(1)
    expect(rig.chat.requests[1]?.messages).toHaveLength(11)
    expect(rig.chat.requests[1]?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining(SUMMARY_PREFIX),
    })
  })

  it('E28a: enabled=false assembles the request even above the old threshold', async () => {
    // The E16 shape (300 CJK code points, budget 700) used to fail proactively;
    // with the master switch off nothing is managed and the request goes out.
    const rig = createTestMachine({
      scripts: [stopScript('收到')],
      resolveModel: () => ({
        modelId: 'm1',
        contextWindow: 1000,
        maxOutput: 300,
        policy: { ...DEFAULT_CONTEXT_POLICY, enabled: false },
      }),
    })
    const outcome = await rig.machine.start({ text: '汉'.repeat(300) })
    expect(outcome.status).toBe('completed')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
    expect(rig.chat.requests).toHaveLength(1)
  })

  it('E28b: enabled=false skips the reactive compaction; the overflow failure stands', async () => {
    const clock = new FakeClock(TURN_TEST_EPOCH)
    const chat = new ScriptedChatPort(clock, [
      {
        steps: [
          { throws: 'context length exceeded', errorCode: 'UPSTREAM_CONTEXT_OVERFLOW' },
        ],
      },
    ])
    const frames: TurnFrame[] = []
    const machine = new TurnMachine({
      sessionId: 's_1',
      chat,
      clock,
      runner: new FakeToolRunner(clock),
      onFrame: (frame) => {
        frames.push(frame)
      },
      resolveModel: () => ({
        modelId: 'm1',
        contextWindow: 200_000,
        policy: { ...DEFAULT_CONTEXT_POLICY, enabled: false },
      }),
    })
    const outcome = await machine.start({ text: '短输入' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error?.code).toBe('CONTEXT_OVERFLOW')
    expect(outcome.error?.message).toContain('disabled')
    // No summary request, no retry: exactly the one failed round.
    expect(chat.requests).toHaveLength(1)
    expect(frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
  })

  it('E32: the summary request streams against the compression model port', async () => {
    const compression = new RecordingChatPort()
    // Threshold 400; the six seeded messages plus the user text estimate above it.
    const rig = createTestMachine({
      scripts: [stopScript('收到')],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500, policy: DEFAULT_CONTEXT_POLICY }),
      initialHistory: seededPairMessages(3),
      compactionChat: async () => compression,
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')

    // The summary request went to the compression model's port, not the session's.
    expect(compression.requests).toHaveLength(1)
    expect(compression.requests[0]?.messages).toHaveLength(1)
    expect(compression.requests[0]?.tools).toBeUndefined()
    // The session port only carried the round request, whose first message is the summary.
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.chat.requests[0]?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining(SUMMARY_PREFIX),
    })
  })

  it('E32: an unresolvable compression model falls back to the session port', async () => {
    const rig = createTestMachine({
      scripts: [stopScript(SUMMARY), stopScript('收到')],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500, policy: DEFAULT_CONTEXT_POLICY }),
      initialHistory: seededPairMessages(3),
      compactionChat: async () => null,
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')
    // The summary request (request 0) and the round (request 1) both hit the session port.
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.chat.requests[0]?.tools).toBeUndefined()
    expect(rig.chat.requests[1]?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining(SUMMARY_PREFIX),
    })
  })
})

function tinyMessages(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: [{ type: 'text' as const, text: `m${i}` }],
  }))
}
