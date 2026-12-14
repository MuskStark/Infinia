import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { fold } from './fold.js'
import { historyFromState } from './history.js'
import { tsAt } from './testing.js'

/**
 * Conversation assembly across tool-call steps (S-06 R15): one model step that
 * ends in tool calls replays as ONE assistant message — the reasoning first
 * (when the step streamed any), then the answer text, then every tool call —
 * followed by one `tool` message per call in order. A final step without tool
 * calls still drops its reasoning (it is not representable as an answer).
 */

const SESSION = 's_1'

let seq = 0

function startLog(): Event[] {
  seq = 0
  return [
    { seq: ++seq, ts: tsAt(seq), sessionId: SESSION, turnId: null, type: 'session.created', payload: { sessionId: SESSION } },
  ]
}

function turnStart(frames: Event[], turnId: string, text: string): void {
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'turn.started',
    payload: { turnId, input: { text } },
  })
}

/** One streamed message part: `started` → one `delta` (skipped when empty) → `completed`. */
function message(frames: Event[], turnId: string, messageId: string, part: 'text' | 'reasoning', text: string): void {
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'message.started',
    payload: { messageId, part },
  })
  if (text.length > 0) {
    frames.push({
      seq: ++seq,
      ts: tsAt(seq),
      sessionId: SESSION,
      turnId,
      type: 'message.delta',
      payload: { messageId, part, text },
    })
  }
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'message.completed',
    payload: { messageId, part },
  })
}

/** One tool call that completes with a text output. */
function toolCall(
  frames: Event[],
  turnId: string,
  callId: string,
  tool: string,
  input: Record<string, string>,
  output: string,
): void {
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'tool.call.created',
    payload: { callId, tool, effect: 'read', target: '.', input },
  })
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'tool.call.completed',
    payload: { callId, tool, effect: 'read', target: '.', durationMs: 5, summary: 'done', output },
  })
}

function turnDone(frames: Event[], turnId: string): void {
  frames.push({
    seq: ++seq,
    ts: tsAt(seq),
    sessionId: SESSION,
    turnId,
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 1, outputTokens: 1 } },
  })
}

function historyOf(frames: Event[]): ReturnType<typeof historyFromState> {
  return historyFromState(fold(frames))
}

describe('historyFromState (S-06 R15 tool-call steps, S-01 R4a)', () => {
  it('replays a reasoning + tool-call step as ONE assistant message then the result', () => {
    const frames = startLog()
    turnStart(frames, 't_1', '列出文件')
    message(frames, 't_1', 'm_1', 'reasoning', '先看目录')
    toolCall(frames, 't_1', 'c_1', 'list-dir', { path: '.' }, 'a.ts')
    turnDone(frames, 't_1')
    expect(historyOf(frames)).toEqual([
      { role: 'user', content: [{ type: 'text', text: '列出文件' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '先看目录' },
          { type: 'tool_call', callId: 'c_1', name: 'list-dir', arguments: { path: '.' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'a.ts' }], isError: false }],
      },
    ])
  })

  it('replays reasoning, text and two tool calls of one step in order, each with its result', () => {
    const frames = startLog()
    turnStart(frames, 't_1', '比一比')
    message(frames, 't_1', 'm_1', 'reasoning', 'why')
    message(frames, 't_1', 'm_2', 'text', 'see')
    toolCall(frames, 't_1', 'c_1', 'list-dir', { path: '.' }, 'out-1')
    toolCall(frames, 't_1', 'c_2', 'read-file', { path: 'a.ts' }, 'out-2')
    turnDone(frames, 't_1')
    expect(historyOf(frames)).toEqual([
      { role: 'user', content: [{ type: 'text', text: '比一比' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'text', text: 'see' },
          { type: 'tool_call', callId: 'c_1', name: 'list-dir', arguments: { path: '.' } },
          { type: 'tool_call', callId: 'c_2', name: 'read-file', arguments: { path: 'a.ts' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'out-1' }], isError: false }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_2', content: [{ type: 'text', text: 'out-2' }], isError: false }],
      },
    ])
  })

  it('drops reasoning on the final step (no tool calls): assistant carries the text only', () => {
    const frames = startLog()
    turnStart(frames, 't_1', '总结')
    message(frames, 't_1', 'm_1', 'reasoning', 'hm')
    message(frames, 't_1', 'm_2', 'text', 'done')
    turnDone(frames, 't_1')
    expect(historyOf(frames)).toEqual([
      { role: 'user', content: [{ type: 'text', text: '总结' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
    ])
  })

  it('omits the reasoning part for a step that streamed none (no empty part is invented)', () => {
    // A step that streams only tool calls — no message frames at all (the
    // recovery path keeps its one-assistant-message-per-call shape).
    const frames = startLog()
    turnStart(frames, 't_1', '列出文件')
    toolCall(frames, 't_1', 'c_1', 'list-dir', { path: '.' }, 'a.ts')
    turnDone(frames, 't_1')
    expect(historyOf(frames)).toEqual([
      { role: 'user', content: [{ type: 'text', text: '列出文件' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool_call', callId: 'c_1', name: 'list-dir', arguments: { path: '.' } }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'a.ts' }], isError: false }],
      },
    ])
  })
})
