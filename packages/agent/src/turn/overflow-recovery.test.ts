import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { SUMMARY_PREFIX } from '../context/index.js'
import type { TurnFrame } from './frames.js'
import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream } from './testing.js'

/**
 * R30 (E25–E27): a provider-reported context overflow (`UPSTREAM_CONTEXT_
 * OVERFLOW`, S-06 code table) no longer kills the turn outright. The machine
 * runs the SAME compaction closed loop as the proactive checkpoint (S-05
 * R15/R16), publishes the same `context.compacted` frame, and retries the
 * model request exactly once; a second overflow in the same model step fails
 * the turn exactly as R11 always did. A different upstream error and a user
 * cancel never enter the path.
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

function cjkHistory(): ChatMessage[] {
  const seeded: ChatMessage[] = []
  for (let index = 0; index < 4; index += 1) {
    seeded.push({ role: 'user', content: [{ type: 'text', text: `问题${index}${'汉'.repeat(30)}` }] })
    seeded.push({ role: 'assistant', content: [{ type: 'text', text: `回答${index}${'汉'.repeat(30)}` }] })
  }
  return seeded
}

/** The overflow attempt: the stream throws the S-06 classified adapter error. */
function overflowScript(startAt: number, message = 'prompt is too long'): ScriptedStream {
  return {
    startAt,
    steps: [{ at: startAt, throws: message, errorCode: 'UPSTREAM_CONTEXT_OVERFLOW' }],
  }
}

function summaryScript(startAt: number): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'text.delta', delta: SUMMARY } }] }
}

function finalScript(startAt: number, text = '收到'): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: text } },
      { at: startAt, event: { type: 'finish', reason: 'stop' } },
    ],
  }
}

describe('reactive compaction on provider context overflow (S-01 R30/E25–E27)', () => {
  it('E25: first request overflows, compaction runs once, retry succeeds with the compacted history', async () => {
    const rig = createTestMachine({
      initialHistory: cjkHistory(),
      scripts: [overflowScript(T0 + 100), summaryScript(T0 + 200), finalScript(T0 + 300)],
    })
    const outcome = await rig.machine.start({ text: '继续任务' })
    expect(outcome.status).toBe('completed')

    // The compaction frame is published exactly once, between the two attempts.
    const compacted = rig.frames.filter(
      (frame): frame is Extract<TurnFrame, { type: 'context.compacted' }> => frame.type === 'context.compacted',
    )
    expect(compacted).toHaveLength(1)
    expect(compacted[0]?.payload).toEqual({ summary: SUMMARY, droppedMessages: 5 })
    const startedFrames = rig.frames
      .map((frame, index) => ({ frame, index }))
      .filter(({ frame }) => frame.type === 'message.started')
    expect(startedFrames).toHaveLength(2)
    const compactedIndex = rig.frames.findIndex((frame) => frame.type === 'context.compacted')
    expect(compactedIndex).toBeGreaterThan(startedFrames[0]?.index ?? -1)
    expect(compactedIndex).toBeLessThan(startedFrames[1]?.index ?? -1)

    // Three stream calls: attempt (overflow), summary request, retry.
    expect(rig.chat.requests).toHaveLength(3)
    const [attempt, summaryRequest, retry] = rig.chat.requests
    expect(attempt?.messages).toHaveLength(9)
    expect(summaryRequest?.messages).toHaveLength(1)
    expect(summaryRequest?.tools).toBeUndefined()
    // The retry carries the compacted working set: shorter, summary first.
    expect(retry?.messages).toHaveLength(5)
    expect((retry?.messages.length ?? 0)).toBeLessThan(attempt?.messages.length ?? 0)
    expect(retry?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining(SUMMARY_PREFIX),
    })
    expect(retry?.messages[retry.messages.length - 1]?.content[0]).toEqual({
      type: 'text',
      text: '继续任务',
    })
  })

  it('E26: a second overflow on the retry fails the turn as R11, after exactly two model requests', async () => {
    const rig = createTestMachine({
      initialHistory: cjkHistory(),
      scripts: [overflowScript(T0 + 100), summaryScript(T0 + 200), overflowScript(T0 + 300)],
    })
    const outcome = await rig.machine.start({ text: '继续任务' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toEqual({ code: 'UPSTREAM_ERROR', message: 'prompt is too long' })
    expect(rig.machine.status).toBe('idle')

    // Exactly one compaction, then no third attempt.
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(1)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
    // Stream calls: attempt, summary request, retry — two model requests only.
    expect(rig.chat.requests).toHaveLength(3)
    expect(rig.chat.requests[1]?.messages).toHaveLength(1)
    expect(rig.chat.requests[1]?.tools).toBeUndefined()
  })

  it('E27: a different upstream error fails the turn as R11 without any compaction', async () => {
    const rig = createTestMachine({
      initialHistory: cjkHistory(),
      scripts: [
        { startAt: T0 + 100, steps: [{ at: T0 + 100, throws: 'rate limited', errorCode: 'UPSTREAM_RATE_LIMITED' }] },
      ],
    })
    const outcome = await rig.machine.start({ text: '继续任务' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toEqual({ code: 'UPSTREAM_ERROR', message: 'rate limited' })
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
  })

  it('R30: overflow with nothing foldable fails with CONTEXT_OVERFLOW and no retry', async () => {
    const rig = createTestMachine({
      scripts: [overflowScript(T0 + 100)],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toEqual({
      code: 'CONTEXT_OVERFLOW',
      message: 'nothing to fold: the working set is within the retained message window',
    })
    // The failed compaction attempt made no summary request and no retry ran.
    expect(rig.chat.requests).toHaveLength(1)
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
  })
})
