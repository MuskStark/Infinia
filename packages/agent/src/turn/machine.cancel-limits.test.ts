import { describe, expect, it } from 'vitest'

import { TurnError } from './errors.js'
import type { ToolCallEvent } from './tool-runner.js'
import { createTestMachine, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { ScriptedStream } from './testing.js'

const T0 = TURN_TEST_EPOCH
const iso = (ms: number): string => new Date(ms).toISOString()

const readCallDrafts = (callId: string): ToolCallEvent[] => [
  { type: 'tool.call.created', payload: { callId, tool: 'read', effect: 'read', target: 'src/index.ts' } },
  { type: 'tool.call.running', payload: { callId, tool: 'read', effect: 'read', target: 'src/index.ts' } },
]

describe('TurnMachine cancel, limits and approval state (S-01 E9–E13, R15, R17)', () => {
  it('E9: cancel during a running tool aborts it and ends with turn.cancelled', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 200, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { at: T0 + 200, event: { type: 'tool_call.end', callId: 'c_1' } },
            { at: T0 + 200, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 200, event: { type: 'finish', reason: 'tool_calls' } },
          ],
        },
      ],
      runnerSteps: [{ hold: true, start: readCallDrafts('c_1'), end: [] }],
    })
    const promise = rig.machine.start({ text: '读一下文件' })
    await waitFor(() => rig.runner.calls.length === 1)
    rig.machine.cancel()
    const outcome = await promise
    expect(outcome).toEqual({ turnId: 't_1', status: 'cancelled' })
    expect(rig.runner.signals[0]?.aborted).toBe(true)
    expect(rig.frames.at(-1)).toEqual({
      ts: iso(T0 + 200),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.cancelled',
      payload: { turnId: 't_1' },
    })
    expect(rig.frames.some((f) => f.type === 'tool.call.completed')).toBe(false)
    expect(rig.frames.some((f) => f.type === 'turn.completed')).toBe(false)
    expect(rig.machine.status).toBe('idle')
  })

  it('R15/R18: a queued item starts even when the active turn was cancelled', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          steps: [
            { event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { event: { type: 'tool_call.end', callId: 'c_1' } },
            { event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { event: { type: 'finish', reason: 'tool_calls' } },
          ],
        },
        {
          startAt: T0 + 300,
          steps: [
            { at: T0 + 300, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 300, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
      runnerSteps: [{ hold: true, start: readCallDrafts('c_1'), end: [] }],
    })
    const promise = rig.machine.start({ text: '第一条' })
    await waitFor(() => rig.runner.calls.length === 1)
    await rig.machine.queue({ text: '接力' })
    rig.machine.cancel()
    const outcome = await promise
    expect(outcome.status).toBe('cancelled')
    await rig.machine.whenSettled()
    const types = rig.frames.map((frame) => `${frame.type}:${frame.turnId}`)
    expect(types).toContain('turn.cancelled:t_1')
    expect(types[types.indexOf('turn.cancelled:t_1') + 1]).toBe('turn.started:t_2')
    expect(types.at(-1)).toBe('turn.completed:t_2')
    expect(rig.machine.status).toBe('idle')
  })

  it('E10/R19: cancel while idle is UNPROCESSABLE_SESSION_IDLE', () => {
    const rig = createTestMachine()
    let caught: unknown
    try {
      rig.machine.cancel()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(TurnError)
    expect(caught instanceof TurnError && caught.code).toBe('UNPROCESSABLE_SESSION_IDLE')
    expect(rig.frames).toEqual([])
  })

  it('E11: round limit — the tripping calls are neither judged nor executed', async () => {
    const toolScript = (callId: string, startAt: number): ScriptedStream => ({
      startAt,
      steps: [
        { at: startAt, event: { type: 'tool_call.begin', callId, name: 'read' } },
        { at: startAt, event: { type: 'tool_call.end', callId } },
        { at: startAt, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
        { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
      ],
    })
    const rig = createTestMachine({
      maxToolRounds: 2,
      scripts: [toolScript('c_1', T0 + 100), toolScript('c_2', T0 + 200), toolScript('c_3', T0 + 300)],
    })
    const outcome = await rig.machine.start({ text: '循环调用工具' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'TURN_ROUND_LIMIT_EXCEEDED', message: 'tool round limit exceeded' },
    })
    expect(rig.frames.filter((f) => f.type === 'tool.call.created')).toHaveLength(2)
    expect(rig.frames.at(-1)).toEqual({
      ts: iso(T0 + 300),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.failed',
      payload: {
        turnId: 't_1',
        error: { code: 'TURN_ROUND_LIMIT_EXCEEDED', message: 'tool round limit exceeded' },
      },
    })
    expect(rig.frames.some((f) => f.type === 'turn.completed')).toBe(false)
    expect(rig.runner.calls.map((call) => call.callId)).toEqual(['c_1', 'c_2'])
    expect(rig.machine.status).toBe('idle')
  })

  it('E12: wall-clock limit aborts the model stream, then turn.failed (default raised 2026-12-04)', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 200, event: { type: 'text.delta', delta: '慢慢写' } },
            { holdUntilAbort: true },
          ],
        },
      ],
    })
    const promise = rig.machine.start({ text: '长任务' })
    rig.clock.advance(T0 + 3600000 - rig.clock.now())
    const outcome = await promise
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'TURN_TIME_LIMIT_EXCEEDED', message: 'turn wall-clock limit exceeded' },
    })
    expect(rig.chat.signals[0]?.aborted).toBe(true)
    expect(rig.frames.at(-1)).toEqual({
      ts: '2026-12-02T09:00:00.000Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.failed',
      payload: {
        turnId: 't_1',
        error: { code: 'TURN_TIME_LIMIT_EXCEEDED', message: 'turn wall-clock limit exceeded' },
      },
    })
    expect(rig.frames.some((f) => f.type === 'message.completed')).toBe(false)
    expect(rig.frames.some((f) => f.type === 'turn.cancelled')).toBe(false)
    expect(rig.machine.status).toBe('idle')
  })

  it('S-01 state machine: awaiting-approval while an approval is pending, back to running on resolve', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 100,
          steps: [
            { at: T0 + 100, event: { type: 'tool_call.begin', callId: 'c_1', name: 'run-command' } },
            { at: T0 + 100, event: { type: 'tool_call.end', callId: 'c_1' } },
            { at: T0 + 100, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 100, event: { type: 'finish', reason: 'tool_calls' } },
          ],
        },
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 200, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 200, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
      runnerSteps: [
        {
          hold: true,
          start: [
            {
              type: 'tool.call.created',
              payload: { callId: 'c_1', tool: 'run-command', effect: 'execute', target: 'npm test' },
            },
            {
              type: 'tool.call.running',
              payload: { callId: 'c_1', tool: 'run-command', effect: 'execute', target: 'npm test' },
            },
            {
              type: 'approval.requested',
              payload: {
                approvalId: 'a_1',
                callId: 'c_1',
                title: 'Run command',
                command: 'npm test',
                reason: 'execute/workspace requires approval under workspace-write',
                options: ['allow-once', 'allow-always', 'deny'],
              },
            },
          ],
          end: [
            { type: 'approval.resolved', payload: { approvalId: 'a_1', decision: 'allow-once', by: 'user' } },
            { type: 'tool.call.completed', payload: { callId: 'c_1', tool: 'run-command', effect: 'execute', target: 'npm test', durationMs: 0, summary: 'npm test' } },
          ],
        },
      ],
    })
    const promise = rig.machine.start({ text: '跑一下测试' })
    await waitFor(() => rig.runner.calls.length === 1)
    expect(rig.machine.status).toBe('awaiting-approval')
    rig.runner.release()
    await promise
    const types = rig.frames.map((frame) => `${frame.type}:${frame.turnId}`)
    expect(types).toContain('approval.requested:t_1')
    expect(types).toContain('approval.resolved:t_1')
    expect(types.at(-1)).toBe('turn.completed:t_1')
    expect(rig.machine.status).toBe('idle')
  })
})
