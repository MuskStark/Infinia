import { describe, expect, it } from 'vitest'

import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'
import type { ScriptedStream, ScriptedStreamStep } from './testing.js'

const T0 = TURN_TEST_EPOCH

/**
 * R35 (E38–E42): a retryable mid-stream failure no longer fails the turn.
 * The machine keeps the R28 retention semantics (committed step + synthetic
 * `UPSTREAM_INTERRUPTED` results), then re-requests the model from the
 * retained anchor with its own per-turn budget (`streamRecoveryAttempts`,
 * default 2, shared across steps). Non-retryable failures and user cancels
 * fail immediately; exhausted budget fails as R11 always did. Design
 * reference: ZCode `model/stream-error-retry.md`「恢复语义」 and
 * `model/streaming-tool-execution-and-recovery.md`「Recovery Anchors」.
 */

const INTERRUPTED = {
  code: 'UPSTREAM_INTERRUPTED',
  message: 'model stream interrupted; the call was not run, retry if still needed',
}

/** A tool round: one complete call, usage, finish tool_calls. */
function toolRound(callId: string, startAt: number): ScriptedStream {
  const steps: ScriptedStreamStep[] = [
    { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
    { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: '{"path":"a.ts"}' } },
    { at: startAt, event: { type: 'tool_call.end', callId } },
    { at: startAt, event: { type: 'usage', usage: { inputTokens: 5, outputTokens: 5 } } },
    { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
  ]
  return { startAt, steps }
}

/** Text then a complete call, then the stream dies with a retryable error. */
function failAfterCommittedCall(startAt: number, callId: string, text: string): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: text } },
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
      { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: '{"path":"a.ts"}' } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, throws: 'connection reset', retryable: true },
    ],
  }
}

/** Partial text only, then the stream dies with a retryable error (E41/B4). */
function failAfterText(startAt: number, text: string): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: text } },
      { at: startAt, throws: 'connection reset', retryable: true },
    ],
  }
}

/** A non-retryable classified failure (auth): R35 says fail immediately. */
function failNonRetryable(startAt: number, callId: string, text: string): ScriptedStream {
  return {
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: text } },
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, throws: 'auth failed', errorCode: 'UPSTREAM_AUTH_FAILED' },
    ],
  }
}

/** Plain final round with an optional reply text. */
function finalScript(startAt: number, text = ''): ScriptedStream {
  const steps: ScriptedStreamStep[] = []
  if (text !== '') steps.push({ at: startAt, event: { type: 'text.delta', delta: text } })
  steps.push({ at: startAt, event: { type: 'finish', reason: 'stop' } })
  return { startAt, steps }
}

const failedPayloadOf = (frame: { payload: unknown }): unknown =>
  (frame.payload as { error?: unknown }).error

describe('stream recovery from the retained anchor (S-01 R35/E38–E42)', () => {
  it('E38/B1: retryable failure after a committed call retries and completes, one interrupted result', async () => {
    const rig = createTestMachine({
      scripts: [
        toolRound('c_1', T0 + 100),
        failAfterCommittedCall(T0 + 200, 'c_2', '再读一下'),
        finalScript(T0 + 300, '已恢复'),
        finalScript(T0 + 1000),
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(3)

    // Exactly one interrupted frame, with the R28b text, for the committed c_2.
    const failed = rig.frames.filter((frame) => frame.type === 'tool.call.failed')
    expect(failed).toHaveLength(1)
    expect(failed[0]?.type === 'tool.call.failed' && failed[0].payload).toEqual({
      callId: 'c_2',
      tool: 'read',
      effect: 'read',
      target: 'read',
      durationMs: 0,
      error: INTERRUPTED,
    })
    // c_2 was never judged or executed; only c_1 ran.
    expect(rig.runner.calls.map((call) => call.callId)).toEqual(['c_1'])
    // The failed step published no message.completed / usage.updated (R28c).
    const completedIds = rig.frames
      .filter((frame) => frame.type === 'message.completed')
      .map((frame) => (frame.payload as { messageId: string }).messageId)
    expect(completedIds).not.toContain('m_2')

    // The retry request leaves from the retained anchor: step 1 + its result,
    // then the retained step 2 with its interrupted results.
    expect(rig.chat.requests[2]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
      {
        role: 'assistant',
        content: [{ type: 'tool_call', callId: 'c_1', name: 'read', arguments: { path: 'a.ts' } }],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_1', content: [{ type: 'text', text: 'done:read' }], isError: false }],
      },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '再读一下' },
          { type: 'tool_call', callId: 'c_2', name: 'read', arguments: { path: 'a.ts' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'c_2', content: [{ type: 'text', text: INTERRUPTED.message }], isError: true }],
      },
    ])

    // The turn continues after the retry; the next turn's request carries the
    // retry's reply in history (E24-style continuation from the anchor).
    const second = await rig.machine.start({ text: '第二问' })
    expect(second.status).toBe('completed')
    expect(rig.chat.requests[3]?.messages).toEqual([
      ...(rig.chat.requests[2]?.messages ?? []),
      { role: 'assistant', content: [{ type: 'text', text: '已恢复' }] },
      { role: 'user', content: [{ type: 'text', text: '第二问' }] },
    ])
  })

  it('E39/B2: budget 0 keeps today\'s failure — retention then turn.failed, no retry', async () => {
    const rig = createTestMachine({
      streamRecoveryAttempts: 0,
      scripts: [
        toolRound('c_1', T0 + 100),
        failAfterCommittedCall(T0 + 200, 'c_2', '再读一下'),
        finalScript(T0 + 1000),
      ],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'connection reset' },
    })
    expect(rig.chat.requests).toHaveLength(2)
    // The retained step is still published exactly as R28 (C2a frames).
    const failed = rig.frames.filter((frame) => frame.type === 'tool.call.failed')
    expect(failed).toHaveLength(1)
    expect(failedPayloadOf(failed[0] as { payload: unknown })).toEqual(INTERRUPTED)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
    expect(rig.machine.status).toBe('idle')
  })

  it('E40/B3: a non-retryable failure fails after exactly one request, no retry', async () => {
    const rig = createTestMachine({
      scripts: [failNonRetryable(T0 + 100, 'c_1', '先读配置'), finalScript(T0 + 1000)],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'auth failed' },
    })
    expect(rig.chat.requests).toHaveLength(1)
    // R28 retention still applied, but no recovery attempt consumed.
    expect(rig.frames.filter((frame) => frame.type === 'tool.call.failed')).toHaveLength(1)
    expect(rig.frames.at(-1)?.type).toBe('turn.failed')
    expect(rig.machine.status).toBe('idle')
  })

  it('E41/B4: partial text only is discarded and the retry request does not carry it', async () => {
    const rig = createTestMachine({
      scripts: [failAfterText(T0 + 100, '说到一半'), finalScript(T0 + 200, '好的')],
    })
    const outcome = await rig.machine.start({ text: '第一问' })
    expect(outcome.status).toBe('completed')
    expect(rig.chat.requests).toHaveLength(2)
    // The retry request sees only the user message — no partial assistant text.
    expect(rig.chat.requests[1]?.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '第一问' }] },
    ])
    // The partial line stays user-visible but never completes (R28c wording).
    expect(rig.frames.filter((frame) => frame.type === 'tool.call.failed')).toHaveLength(0)
    const completedIds = rig.frames
      .filter((frame) => frame.type === 'message.completed')
      .map((frame) => (frame.payload as { messageId: string }).messageId)
    expect(completedIds).not.toContain('m_1')
    expect(completedIds).toContain('m_2')
  })

  it('E42/B5: the budget is per turn — two failures across steps complete, a third fails', async () => {
    const completing = createTestMachine({
      scripts: [
        toolRound('c_1', T0 + 100),
        failAfterText(T0 + 200, '第一次中断'),
        toolRound('c_2', T0 + 300),
        failAfterText(T0 + 400, '第二次中断'),
        finalScript(T0 + 500, '完成'),
      ],
    })
    const done = await completing.machine.start({ text: '第一问' })
    expect(done.status).toBe('completed')
    expect(completing.chat.requests).toHaveLength(5)
    expect(completing.frames.filter((frame) => frame.type === 'tool.call.failed')).toHaveLength(0)
    expect(completing.runner.calls.map((call) => call.callId)).toEqual(['c_1', 'c_2'])

    const exhausting = createTestMachine({
      scripts: [
        toolRound('c_1', T0 + 100),
        failAfterText(T0 + 200, '第一次中断'),
        toolRound('c_2', T0 + 300),
        failAfterText(T0 + 400, '第二次中断'),
        toolRound('c_3', T0 + 500),
        failAfterText(T0 + 600, '第三次中断'),
      ],
    })
    const failed = await exhausting.machine.start({ text: '第一问' })
    expect(failed).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'connection reset' },
    })
    expect(exhausting.chat.requests).toHaveLength(6)
    expect(exhausting.frames.at(-1)?.type).toBe('turn.failed')
    expect(exhausting.machine.status).toBe('idle')
  })
})
