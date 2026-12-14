import { describe, expect, it } from 'vitest'

import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream, ScriptedStreamStep } from './testing.js'

const T0 = TURN_TEST_EPOCH
const iso = (ms: number): string => new Date(ms).toISOString()

/**
 * R28: a model-stream failure keeps what the step already committed. A call
 * is committed once its `tool_call.end` arrived; committed calls stay in
 * history with synthetic `UPSTREAM_INTERRUPTED` results so the next turn
 * continues from the step without dangling tool calls. Un-ended calls are
 * dropped; user cancel keeps R17 (nothing appended); `finish:"stop"` with
 * calls keeps processing them (R29). 〔2026-12-04 改〕the interrupted message
 * text follows R35's retry semantics.
 */

const INTERRUPTED = {
  code: 'UPSTREAM_INTERRUPTED',
  message: 'model stream interrupted; the call was not run, retry if still needed',
}

/** R28 script factory: stream `steps`, then the adapter throws (not cancel). */
function failingScript(steps: readonly ScriptedStreamStep[], startAt = T0 + 100): ScriptedStream {
  return { startAt, steps: [...steps, { at: startAt + 100, throws: 'connection reset' }] }
}

/** Plain final round for the follow-up turn (history observation vehicle). */
function finalScript(startAt = T0 + 1000): ScriptedStream {
  return { startAt, steps: [{ at: startAt, event: { type: 'finish', reason: 'stop' } }] }
}

describe('stream failure keeps committed calls (S-01 R28/E22–E24)', () => {
  it('E22: two committed calls survive the failure as one step with two interrupted results', async () => {
    const rig = createTestMachine({
      scripts: [
        failingScript([
          { at: T0 + 100, event: { type: 'text.delta', delta: '先读配置' } },
          { at: T0 + 110, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
          { at: T0 + 120, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"path":"a.ts"}' } },
          { at: T0 + 130, event: { type: 'tool_call.end', callId: 'c_1' } },
          { at: T0 + 140, event: { type: 'tool_call.begin', callId: 'c_2', name: 'read' } },
          { at: T0 + 150, event: { type: 'tool_call.end', callId: 'c_2' } },
        ]),
        finalScript(),
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'connection reset' },
    })
    // Two failed frames, in stream order, with the R28 payload.
    const failed = rig.frames.filter((frame) => frame.type === 'tool.call.failed')
    expect(failed).toEqual([
      {
        ts: iso(T0 + 200),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'tool.call.failed',
        payload: { callId: 'c_1', tool: 'read', effect: 'read', target: 'read', durationMs: 0, error: INTERRUPTED },
      },
      {
        ts: iso(T0 + 200),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'tool.call.failed',
        payload: { callId: 'c_2', tool: 'read', effect: 'read', target: 'read', durationMs: 0, error: INTERRUPTED },
      },
    ])
    expect(rig.frames.at(-1)).toEqual({
      ts: iso(T0 + 200),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.failed',
      payload: { turnId: 't_1', error: { code: 'UPSTREAM_ERROR', message: 'connection reset' } },
    })
    // The calls were never judged or executed, and the abnormal ending
    // publishes no message.completed / usage.updated (R28c, R17 wording).
    expect(rig.runner.calls).toHaveLength(0)
    expect(rig.frames.some((frame) => frame.type === 'tool.call.created')).toBe(false)
    expect(rig.frames.some((frame) => frame.type === 'tool.call.running')).toBe(false)
    expect(rig.frames.some((frame) => frame.type === 'message.completed')).toBe(false)
    expect(rig.frames.some((frame) => frame.type === 'usage.updated')).toBe(false)
  })

  it('E23: a call still streaming its arguments is dropped, the committed one is kept', async () => {
    const rig = createTestMachine({
      scripts: [
        failingScript([
          { at: T0 + 110, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
          { at: T0 + 120, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"path":"a.ts"}' } },
          { at: T0 + 130, event: { type: 'tool_call.end', callId: 'c_1' } },
          { at: T0 + 140, event: { type: 'tool_call.begin', callId: 'c_2', name: 'read' } },
          { at: T0 + 150, event: { type: 'tool_call.delta', callId: 'c_2', argumentsDelta: '{"path":"b' } },
        ]),
        finalScript(),
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome.status).toBe('failed')
    const failed = rig.frames.filter((frame) => frame.type === 'tool.call.failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]?.type === 'tool.call.failed' && failed[0].payload.callId).toBe('c_1')
    // c_2 appears nowhere.
    const mentioned = JSON.stringify(rig.frames)
    expect(mentioned.includes('"c_2"')).toBe(false)
    await rig.machine.start({ text: '第二问' })
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
      {
        role: 'assistant',
        content: [
          { type: 'tool_call', callId: 'c_1', name: 'read', arguments: { path: 'a.ts' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: INTERRUPTED.message }], isError: true }],
      },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ])
  })

  it('R11 unchanged: a failure with no committed call leaves the history alone', async () => {
    const rig = createTestMachine({
      scripts: [
        failingScript([{ at: T0 + 110, event: { type: 'text.delta', delta: '说到一半' } }]),
        finalScript(),
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'connection reset' },
    })
    expect(rig.frames.some((frame) => frame.type === 'tool.call.failed')).toBe(false)
    await rig.machine.start({ text: '第二问' })
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ])
  })

  it('R17 unchanged: user cancel mid-stream appends nothing even with a committed call', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 100,
          steps: [
            { at: T0 + 110, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { at: T0 + 120, event: { type: 'tool_call.end', callId: 'c_1' } },
            { holdUntilAbort: true },
          ],
        },
        finalScript(),
      ],
    })
    const promise = rig.machine.start({ text: '第一问' })
    rig.machine.cancel()
    const outcome = await promise
    expect(outcome).toEqual({ turnId: 't_1', status: 'cancelled' })
    expect(rig.frames.some((frame) => frame.type === 'tool.call.failed')).toBe(false)
    await rig.machine.start({ text: '第二问' })
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ])
  })

  it('E24: the next turn request continues from the retained step, no dangling calls', async () => {
    const rig = createTestMachine({
      scripts: [
        failingScript([
          { at: T0 + 100, event: { type: 'reasoning.delta', delta: 'why' } },
          { at: T0 + 110, event: { type: 'text.delta', delta: '先读配置' } },
          { at: T0 + 120, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
          { at: T0 + 130, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"path":"a.ts"}' } },
          { at: T0 + 140, event: { type: 'tool_call.end', callId: 'c_1' } },
        ]),
        finalScript(),
      ],
    })
    await rig.machine.start({ text: '第一问' })
    const outcome = await rig.machine.start({ text: '第二问' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'text', text: '先读配置' },
          { type: 'tool_call', callId: 'c_1', name: 'read', arguments: { path: 'a.ts' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: INTERRUPTED.message }], isError: true }],
      },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ])
  })

  it('R29 unchanged: tool calls under finish:"stop" are still judged and executed', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 100,
          steps: [
            { at: T0 + 110, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { at: T0 + 120, event: { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"path":"a.ts"}' } },
            { at: T0 + 130, event: { type: 'tool_call.end', callId: 'c_1' } },
            { at: T0 + 140, event: { type: 'usage', usage: { inputTokens: 5, outputTokens: 5 } } },
            { at: T0 + 150, event: { type: 'finish', reason: 'stop' } },
          ],
        },
        {
          startAt: T0 + 1000,
          steps: [
            { at: T0 + 1000, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 1000, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'completed',
      usage: { inputTokens: 6, outputTokens: 6 },
      durationMs: 1000,
    })
    expect(rig.runner.calls.map((call) => call.callId)).toEqual(['c_1'])
    expect(rig.chat.requests[1]?.messages.slice(1)).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'tool_call', callId: 'c_1', name: 'read', arguments: { path: 'a.ts' } }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'done:read' }], isError: false }],
      },
    ])
  })
})
