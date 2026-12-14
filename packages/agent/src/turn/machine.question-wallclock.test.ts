import { describe, expect, it } from 'vitest'

import { createTestMachine, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { ToolCallEvent } from './tool-runner.js'

/**
 * Wall clock × question wait (builtin.md §ask-user, S-15 R36〔2026-12-03 补〕):
 * the turn ceiling freezes while a question parks the turn — waiting for a
 * user is not model time — and the budget frozen at pause time (not a fresh
 * ceiling) resumes when the parking call settles. The question itself is
 * bounded by the broker's `questionTimeoutMs`, not by this ceiling.
 */

const T0 = TURN_TEST_EPOCH
const iso = (ms: number): string => new Date(ms).toISOString()

const askedDraft: ToolCallEvent = {
  type: 'question.asked',
  payload: {
    id: 'q_1',
    sessionId: 's_1',
    turnId: 't_1',
    text: '继续吗？',
    choices: [{ id: 'c1', label: '是' }],
    cardinality: 'single',
    allowFreeText: false,
  },
}

/** Round-1 script: one `ask-user` call; the runner parks on its question. */
const askRound = {
  startAt: T0 + 200,
  steps: [
    { at: T0 + 200, event: { type: 'tool_call.begin', callId: 'c_1', name: 'ask-user' } },
    { at: T0 + 200, event: { type: 'tool_call.end', callId: 'c_1' } },
    { at: T0 + 200, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
    { at: T0 + 200, event: { type: 'finish', reason: 'tool_calls' } },
  ],
} as const

const parkedRunnerStep = {
  hold: true,
  start: [
    { type: 'tool.call.created', payload: { callId: 'c_1', tool: 'ask-user', effect: 'read', target: 'user' } },
    { type: 'tool.call.running', payload: { callId: 'c_1', tool: 'ask-user', effect: 'read', target: 'user' } },
    askedDraft,
  ],
  end: [
    {
      type: 'tool.call.completed',
      payload: { callId: 'c_1', tool: 'ask-user', effect: 'read', target: 'user', durationMs: 0, summary: 'asked user' },
    },
  ],
} as const

describe('TurnMachine wall clock × question wait (S-15 R36〔2026-12-03 补〕)', () => {
  it('freezes the ceiling while parked: a wait far beyond the limit still completes', async () => {
    const rig = createTestMachine({
      wallClockLimitMs: 1000,
      scripts: [
        askRound,
        {
          startAt: T0 + 6300,
          steps: [
            { at: T0 + 6300, event: { type: 'text.delta', delta: '答完了。' } },
            { at: T0 + 6300, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
      runnerSteps: [parkedRunnerStep],
    })
    const promise = rig.machine.start({ text: '问我' })
    await waitFor(() => rig.runner.calls.length === 1)
    // Six seconds against a one-second ceiling: frozen at question.asked, so
    // nothing trips and the turn keeps waiting for the answer.
    rig.clock.advance(6000)
    expect(rig.frames.some((frame) => frame.type === 'turn.failed')).toBe(false)
    rig.runner.release()
    const outcome = await promise
    expect(outcome.status).toBe('completed')
    expect(rig.frames.some((frame) => frame.type === 'question.asked')).toBe(true)
    expect(rig.frames.some((frame) => frame.type === 'turn.failed')).toBe(false)
    expect(rig.frames.at(-1)?.type).toBe('turn.completed')
    expect(rig.machine.status).toBe('idle')
  })

  it('resumes the pre-wait budget on settle: only the frozen remainder is left', async () => {
    const rig = createTestMachine({
      wallClockLimitMs: 1000,
      scripts: [
        askRound,
        { startAt: T0 + 6300, steps: [{ holdUntilAbort: true }] },
      ],
      runnerSteps: [parkedRunnerStep],
    })
    const promise = rig.machine.start({ text: '问我' })
    await waitFor(() => rig.runner.calls.length === 1)
    rig.clock.advance(6000)
    rig.runner.release()
    // The pause froze 800 ms at T0+200; resuming at T0+6200 re-arms exactly
    // that budget (deadline T0+7000), not a fresh full ceiling.
    await waitFor(() => rig.chat.requests.length === 2)
    rig.clock.advance(T0 + 6999 - rig.clock.now())
    expect(rig.frames.some((frame) => frame.type === 'turn.failed')).toBe(false)
    rig.clock.advance(T0 + 7000 - rig.clock.now())
    const outcome = await promise
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'TURN_TIME_LIMIT_EXCEEDED', message: 'turn wall-clock limit exceeded' },
    })
    expect(rig.frames.at(-1)).toEqual({
      ts: iso(T0 + 7000),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.failed',
      payload: {
        turnId: 't_1',
        error: { code: 'TURN_TIME_LIMIT_EXCEEDED', message: 'turn wall-clock limit exceeded' },
      },
    })
    expect(rig.machine.status).toBe('idle')
  })
})
