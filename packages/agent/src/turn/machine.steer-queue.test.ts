import { describe, expect, it } from 'vitest'

import { TurnError } from './errors.js'
import type { ToolCallEvent } from './tool-runner.js'
import { createTestMachine, TURN_TEST_EPOCH, waitFor } from './testing.js'

const T0 = TURN_TEST_EPOCH
const iso = (ms: number): string => new Date(ms).toISOString()

const plainScript = (startAt: number): { startAt: number; steps: [] } => ({ startAt, steps: [] })

describe('TurnMachine steer and queue (S-01 E5–E7, E18, R12–R15)', () => {
  it('E5: steer accepted mid-tool takes effect at the next model boundary', async () => {
    const created: ToolCallEvent = {
      type: 'tool.call.created',
      payload: { callId: 'c_1', tool: 'read', effect: 'read', target: 'src/index.ts' },
    }
    const running: ToolCallEvent = {
      type: 'tool.call.running',
      payload: { callId: 'c_1', tool: 'read', effect: 'read', target: 'src/index.ts' },
    }
    const completed: ToolCallEvent = {
      type: 'tool.call.completed',
      payload: {
        callId: 'c_1',
        tool: 'read',
        effect: 'read',
        target: 'src/index.ts',
        durationMs: 0,
        summary: 'read src/index.ts',
      },
    }
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 300, event: { type: 'text.delta', delta: '查一下' } },
            { at: T0 + 400, event: { type: 'tool_call.begin', callId: 'c_1', name: 'read' } },
            { at: T0 + 400, event: { type: 'tool_call.end', callId: 'c_1' } },
            { at: T0 + 400, event: { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } } },
            { at: T0 + 400, event: { type: 'finish', reason: 'tool_calls' } },
          ],
        },
        { startAt: T0 + 500, steps: [
          { at: T0 + 500, event: { type: 'usage', usage: { inputTokens: 5, outputTokens: 5 } } },
          { at: T0 + 500, event: { type: 'finish', reason: 'stop' } },
        ] },
      ],
      runnerSteps: [{ hold: true, start: [created, running], end: [completed] }],
    })
    const promise = rig.machine.start({ text: '帮我看看这个仓库的结构' })
    await waitFor(() => rig.runner.calls.length === 1)
    expect(rig.machine.status).toBe('running')

    const accepted = await rig.machine.steer({ text: '顺便看下 package.json' })
    expect(accepted).toEqual({ turnId: 't_2', position: 1 })
    expect(rig.frames[7]).toEqual({
      ts: iso(T0 + 400),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'turn.queued',
      payload: { turnId: 't_2', position: 1, text: '顺便看下 package.json' },
    })

    rig.runner.release()
    const outcome = await promise
    expect(outcome.status).toBe('completed')

    // Boundary order: c_1 settles, t_2 starts, round-2 message frames still belong to t_1,
    // and the terminal frame is t_1's turn.completed (queue empty afterwards).
    expect(rig.frames.map((frame) => `${frame.type}:${frame.turnId}`)).toEqual([
      'turn.started:t_1',
      'message.started:t_1',
      'message.delta:t_1',
      'message.completed:t_1',
      'usage.updated:t_1',
      'tool.call.created:t_1',
      'tool.call.running:t_1',
      'turn.queued:t_2',
      'tool.call.completed:t_1',
      'turn.started:t_2',
      'message.started:t_1',
      'message.completed:t_1',
      'usage.updated:t_1',
      'turn.completed:t_1',
    ])
    const steerStarted = rig.frames.find((f) => f.type === 'turn.started' && f.turnId === 't_2')
    expect(steerStarted?.payload).toEqual({
      turnId: 't_2',
      input: { text: '顺便看下 package.json' },
    })
    expect(rig.machine.status).toBe('idle')

    // Round-2 request carries the round-1 backfill and ends with the steer text.
    const second = rig.chat.requests[1]
    expect(second).toBeDefined()
    const messages = second?.messages ?? []
    expect(messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'text', text: '顺便看下 package.json' }] })
    expect(messages.some((m) => m.role === 'assistant' && m.content.some((p) => p.type === 'tool_call' && p.callId === 'c_1'))).toBe(true)
    expect(messages.some((m) => m.role === 'tool' && m.content.some((p) => p.type === 'tool_result' && p.callId === 'c_1'))).toBe(true)
  })

  it('E6: two queued messages get positions 1 and 2', async () => {
    const rig = createTestMachine({
      scripts: [plainScript(T0 + 100), plainScript(T0 + 200), plainScript(T0 + 300)],
    })
    const promise = rig.machine.start({ text: '起点' })
    expect(rig.machine.queue({ text: '排队一' })).toEqual({ turnId: 't_2', position: 1 })
    expect(rig.machine.queue({ text: '排队二' })).toEqual({ turnId: 't_3', position: 2 })
    expect(rig.frames[1]).toEqual({
      ts: iso(T0 + 100),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'turn.queued',
      payload: { turnId: 't_2', position: 1, text: '排队一' },
    })
    expect(rig.frames[2]).toEqual({
      ts: iso(T0 + 100),
      sessionId: 's_1',
      turnId: 't_3',
      type: 'turn.queued',
      payload: { turnId: 't_3', position: 2, text: '排队二' },
    })
    await promise
    await rig.machine.whenSettled()
    expect(rig.machine.status).toBe('idle')
  })

  it('E7: after the terminal frame the lowest position dequeues as a new turn', async () => {
    const rig = createTestMachine({
      scripts: [plainScript(T0 + 100), plainScript(T0 + 200), plainScript(T0 + 300)],
    })
    const promise = rig.machine.start({ text: '起点' })
    await rig.machine.queue({ text: '排队一' })
    await rig.machine.queue({ text: '排队二' })
    await promise
    const types = rig.frames.map((frame) => `${frame.type}:${frame.turnId}`)
    const completedIndex = types.indexOf('turn.completed:t_1')
    expect(types[completedIndex + 1]).toBe('turn.started:t_2')
    await rig.machine.whenSettled()
    const finalTypes = rig.frames.map((frame) => `${frame.type}:${frame.turnId}`)
    expect(finalTypes.at(-1)).toBe('turn.completed:t_3')
    expect(finalTypes.indexOf('turn.started:t_3')).toBeGreaterThan(finalTypes.indexOf('turn.completed:t_2'))
    const first = rig.frames.find((f) => f.type === 'turn.started' && f.turnId === 't_2')
    // R42 补〔2026-12-30 · 安全审查〕: a queued user item normalizes to origin user.
    expect(first?.payload).toEqual({ turnId: 't_2', input: { text: '排队一', origin: 'user' } })
    expect(rig.machine.status).toBe('idle')
  })

  it('E18: steer/queue while idle is UNPROCESSABLE_SESSION_IDLE with no frames', async () => {
    const rig = createTestMachine()
    let steerError: unknown
    let queueError: unknown
    try {
      await rig.machine.steer({ text: '插队' })
    } catch (error) {
      steerError = error
    }
    try {
      await rig.machine.queue({ text: '排队' })
    } catch (error) {
      queueError = error
    }
    expect(steerError).toBeInstanceOf(TurnError)
    expect(steerError instanceof TurnError && steerError.code).toBe('UNPROCESSABLE_SESSION_IDLE')
    expect(queueError).toBeInstanceOf(TurnError)
    expect(queueError instanceof TurnError && queueError.code).toBe('UNPROCESSABLE_SESSION_IDLE')
    expect(rig.frames).toEqual([])
    expect(rig.machine.status).toBe('idle')
  })
})
