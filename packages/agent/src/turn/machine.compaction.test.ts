import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { SUMMARY_PREFIX } from '../context/index.js'
import type { TurnFrame } from './frames.js'
import { createTestMachine } from './testing.js'

/**
 * The closed compaction loop (S-05 R15–R19, 〔2026-12-03 补〕, E15/E16): the
 * checkpoint before each model request compacts when the estimate reaches
 * the threshold and injects the summary as the next request's first message;
 * overflow fails the turn with `CONTEXT_OVERFLOW` before any request.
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

describe('TurnMachine compaction checkpoint (S-05 E15/E16, R15–R19)', () => {
  it('E15: compact above the threshold; the next request starts with the summary message', async () => {
    // Budget 500, threshold 400. Six seeded messages of 35 CJK code points
    // plus the 4-CJK user text estimate to ~434 ≥ 400 with 3 foldable.
    const seeded: ChatMessage[] = []
    for (let index = 0; index < 3; index += 1) {
      seeded.push(cjkMessage('user', `问题${index}${'汉'.repeat(30)}`))
      seeded.push(cjkMessage('assistant', `回答${index}${'汉'.repeat(30)}`))
    }
    const rig = createTestMachine({
      scripts: [
        { steps: [
          { event: { type: 'text.delta', delta: SUMMARY } },
          { event: { type: 'finish', reason: 'stop' } },
        ] },
        { steps: [
          { event: { type: 'text.delta', delta: '收到' } },
          { event: { type: 'finish', reason: 'stop' } },
        ] },
      ],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seeded,
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('completed')

    // One compaction record, published before the round's message frames.
    const compacted = rig.frames.filter((frame) => frame.type === 'context.compacted')
    expect(compacted).toHaveLength(1)
    const compactedFrame = rig.frames.find(
      (frame): frame is Extract<TurnFrame, { type: 'context.compacted' }> => frame.type === 'context.compacted',
    )
    expect(compactedFrame?.payload).toEqual({
      summary: SUMMARY,
      droppedMessages: 3,
    })
    const firstMessageIndex = rig.frames.findIndex((frame) => frame.type === 'message.started')
    const compactedIndex = rig.frames.findIndex((frame) => frame.type === 'context.compacted')
    expect(compactedIndex).toBe(1)
    expect(firstMessageIndex).toBeGreaterThan(compactedIndex)

    // Request 0 is the summary request (single user message, no tools).
    const summaryRequest = rig.chat.requests[0]
    expect(summaryRequest?.messages).toHaveLength(1)
    expect(summaryRequest?.tools).toBeUndefined()
    expect(summaryRequest?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining('Summarize the earlier conversation excerpts'),
    })
    // Request 1 is the round: its first message carries the summary prefix.
    const roundRequest = rig.chat.requests[1]
    expect(roundRequest?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining(SUMMARY_PREFIX),
    })
    // The retained messages follow the summary.
    expect(roundRequest?.messages).toHaveLength(5)
  })

  it('E16: overflow with nothing foldable fails the turn before any model request', async () => {
    const rig = createTestMachine({
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 300 }),
    })
    const outcome = await rig.machine.start({ text: '汉'.repeat(300) })
    expect(outcome.status).toBe('failed')
    expect(outcome.error).toEqual({
      code: 'CONTEXT_OVERFLOW',
      message: 'context estimate exceeds the model budget with nothing to fold',
    })
    expect(rig.chat.requests).toHaveLength(0)
    expect(rig.frames.map((frame) => frame.type)).toEqual(['turn.started', 'turn.failed'])
    expect(rig.machine.status).toBe('idle')
  })

  it('R17: a summary that never comes back well-formed fails the turn with COMPACTION_FAILED', async () => {
    const seeded: ChatMessage[] = []
    for (let index = 0; index < 3; index += 1) {
      seeded.push(cjkMessage('user', `问题${index}${'汉'.repeat(30)}`))
      seeded.push(cjkMessage('assistant', `回答${index}${'汉'.repeat(30)}`))
    }
    const rig = createTestMachine({
      scripts: [
        { steps: [{ event: { type: 'text.delta', delta: 'not a summary' } }, { event: { type: 'finish', reason: 'stop' } }] },
        { steps: [{ event: { type: 'text.delta', delta: 'still not a summary' } }, { event: { type: 'finish', reason: 'stop' } }] },
      ],
      resolveModel: () => ({ modelId: 'm1', contextWindow: 1000, maxOutput: 500 }),
      initialHistory: seeded,
    })
    const outcome = await rig.machine.start({ text: '检查压缩' })
    expect(outcome.status).toBe('failed')
    expect(outcome.error?.code).toBe('COMPACTION_FAILED')
    expect(rig.frames.filter((frame) => frame.type === 'context.compacted')).toHaveLength(0)
    // R10: the working set is untouched — only the two summary attempts ran.
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
  })
})
