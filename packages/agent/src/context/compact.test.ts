/// <reference types="node" />

import { describe, expect, it } from 'vitest'
import {
  EventSchemas,
  FakeChatPort,
  type ChatEvent,
  type ChatMessage,
  type ChatPort,
  type ChatRequest,
} from '@infinia/v2-protocol'

import { decideContext } from './budget.js'
import { compact } from './compact.js'
import { withSummaryMessage } from './summary.js'

const GOOD_SUMMARY = [
  '## Goal',
  '- Finish the turn',
  '',
  '## Decisions',
  '(none)',
  '',
  '## Facts',
  '- 30 messages exchanged',
  '',
  '## Open items',
  '(none)',
  '',
].join('\n')

const BAD_SUMMARY = GOOD_SUMMARY.split('\n')
  .filter((line) => line !== '## Open items')
  .join('\n')

function workingSet(count: number): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: [{ type: 'text', text: `message ${i}` }],
  }))
}

function textScript(text: string): ChatEvent[] {
  return [
    { type: 'text.delta', delta: text },
    { type: 'finish', reason: 'stop' },
  ]
}

/** E11 helper: a ChatPort whose stream calls always throw. */
class FailingChatPort implements ChatPort {
  calls = 0

  async *stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    void request
    void signal
    this.calls += 1
    throw new Error('provider unreachable')
  }
}

describe('compact', () => {
  it('E6: folds all but the last 4 messages and yields one compacted record', async () => {
    const chat = new FakeChatPort([textScript(GOOD_SUMMARY)])
    const set = workingSet(30)

    const result = await compact(set, chat)

    expect(result).toEqual({ summary: GOOD_SUMMARY, droppedMessages: 26 })
    expect(chat.requests).toHaveLength(1)
    const request = chat.requests[0]
    expect(request?.tools).toBeUndefined()
    expect(request?.messages).toHaveLength(1)
    expect(request?.messages[0]?.role).toBe('user')

    // The record matches the protocol `context.compacted` frame schema.
    const schema = EventSchemas.find((member) => member.shape.type.value === 'context.compacted')
    const frame = schema?.parse({
      seq: 1,
      ts: '2026-12-02T00:00:00.000Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'context.compacted',
      payload: { summary: result.summary, droppedMessages: result.droppedMessages },
    })
    expect(frame?.type).toBe('context.compacted')
    expect(frame?.payload).toEqual({ summary: GOOD_SUMMARY, droppedMessages: 26 })

    // R8: the summary enters the next request as the first message.
    const next = withSummaryMessage(set, result.summary)
    const part = next[0]?.content[0]
    if (part?.type !== 'text') throw new Error('expected a text part')
    expect(part.text.startsWith('Session summary of earlier context:')).toBe(true)

    // §3.7: the working set itself is not mutated — the caller derives a new one.
    expect(set).toHaveLength(30)
  })

  it('E30: a retainedMessages option folds down to that window (R6, 2026-12-13)', async () => {
    const chat = new FakeChatPort([textScript(GOOD_SUMMARY)])
    const set = workingSet(30)

    const result = await compact(set, chat, { retainedMessages: 10 })

    expect(result).toEqual({ summary: GOOD_SUMMARY, droppedMessages: 20 })
    // Nothing is foldable within the window → R11 overflow.
    await expect(compact(set.slice(0, 10), chat, { retainedMessages: 10 })).rejects.toMatchObject({
      code: 'CONTEXT_OVERFLOW',
    })
  })

  it('E7: below threshold nothing is requested', () => {
    const chat = new FakeChatPort([])
    const set = workingSet(30)
    expect(decideContext(98_303, 122_880, set.length - 4)).toBe('ok')
    expect(chat.requests).toHaveLength(0)
  })

  it('E10: a malformed summary is retried once, then succeeds', async () => {
    const chat = new FakeChatPort([textScript(BAD_SUMMARY), textScript(GOOD_SUMMARY)])
    const result = await compact(workingSet(30), chat)
    expect(result.summary).toBe(GOOD_SUMMARY)
    expect(result.droppedMessages).toBe(26)
    expect(chat.requests).toHaveLength(2)
  })

  it('E11: two provider failures reject with COMPACTION_FAILED and keep the working set', async () => {
    const chat = new FailingChatPort()
    const set = workingSet(30)
    const failure = compact(set, chat)
    await expect(failure).rejects.toMatchObject({
      name: 'ContextError',
      code: 'COMPACTION_FAILED',
    })
    expect(chat.calls).toBe(2)
    expect(set).toHaveLength(30)
  })

  it('E10/R10: two malformed summaries also reject with COMPACTION_FAILED', async () => {
    const chat = new FakeChatPort([textScript(BAD_SUMMARY), textScript(BAD_SUMMARY)])
    await expect(compact(workingSet(30), chat)).rejects.toMatchObject({
      code: 'COMPACTION_FAILED',
    })
    expect(chat.requests).toHaveLength(2)
  })

  it('E12: nothing foldable rejects with CONTEXT_OVERFLOW and no summary request', async () => {
    const chat = new FakeChatPort([])
    await expect(compact(workingSet(4), chat)).rejects.toMatchObject({
      code: 'CONTEXT_OVERFLOW',
    })
    expect(chat.requests).toHaveLength(0)
  })
})
