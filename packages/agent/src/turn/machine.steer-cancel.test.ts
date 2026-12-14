import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { TurnFrame } from './frames.js'
import { TurnMachine } from './machine.js'
import { createTestMachine, TURN_TEST_EPOCH, waitFor } from './testing.js'
import type { FakeRunnerStep, ScriptedStream } from './testing.js'

const T0 = TURN_TEST_EPOCH

const toolScript = (callId: string): ScriptedStream => ({
  steps: [
    { event: { type: 'tool_call.begin', callId, name: 'read' } },
    { event: { type: 'tool_call.end', callId } },
    { event: { type: 'finish', reason: 'tool_calls' } },
  ],
})

const heldStep = (callId: string): FakeRunnerStep => ({
  hold: true,
  start: [{ type: 'tool.call.created', payload: { callId, tool: 'read', effect: 'read', target: 'src/index.ts' } }],
  end: [],
})

const labels = (frames: readonly TurnFrame[]): string[] => frames.map((frame) => `${frame.type}:${frame.turnId}`)

describe('steer at a cancelled boundary (S-01 R13/R17, code review 2026-12-13)', () => {
  it('R17: a steer queued during a tool is not delivered once the turn is cancelled', async () => {
    const rig = createTestMachine({
      scripts: [toolScript('c_1'), { steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
      runnerSteps: [heldStep('c_1')],
    })
    const promise = rig.machine.start({ text: '读一下' })
    await waitFor(() => rig.runner.calls.length === 1)
    await rig.machine.steer({ text: '顺便看下 package.json' })
    rig.machine.cancel()
    const outcome = await promise
    expect(outcome.status).toBe('cancelled')
    await rig.machine.whenSettled()
    // No steer `turn.started` between the cancel and the terminal frame; the
    // undelivered item stays pending and continues as a turn of its own (R15/R18).
    const frames = labels(rig.frames)
    const cancelledAt = frames.indexOf('turn.cancelled:t_1')
    expect(cancelledAt).toBeGreaterThan(-1)
    expect(frames.slice(0, cancelledAt + 1)).not.toContain('turn.started:t_2')
    expect(frames[cancelledAt + 1]).toBe('turn.started:t_2')
    expect(frames.at(-1)).toBe('turn.completed:t_2')
    expect(rig.machine.status).toBe('idle')
  })

  it('R10: a steer queued during a tool is not delivered once the wall clock tripped', async () => {
    const rig = createTestMachine({
      wallClockLimitMs: 1000,
      scripts: [toolScript('c_1'), { steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
      runnerSteps: [{ ...heldStep('c_1'), advanceMs: 600 }],
    })
    const promise = rig.machine.start({ text: '读一下' })
    await waitFor(() => rig.runner.calls.length === 1)
    await rig.machine.steer({ text: '顺便看下 package.json' })
    rig.runner.release()
    const outcome = await promise
    expect(outcome.status).toBe('failed')
    await rig.machine.whenSettled()
    const frames = labels(rig.frames)
    const failedAt = frames.findIndex((frame) => frame.startsWith('turn.failed:t_1'))
    expect(failedAt).toBeGreaterThan(-1)
    expect(frames.slice(0, failedAt + 1)).not.toContain('turn.started:t_2')
    expect(frames[failedAt + 1]).toBe('turn.started:t_2')
  })
})

describe('queued items always reach a terminal state (S-01 R3/R15, code review 2026-12-13)', () => {
  it('R3/R15: with no model every queued item fails with UNPROCESSABLE_NO_MODEL', async () => {
    let hasModel = true
    const rig = createTestMachine({
      scripts: [{ steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
      resolveModel: () => (hasModel ? { modelId: 'test-model', contextWindow: 200000 } : null),
    })
    const promise = rig.machine.start({ text: '起点' })
    await rig.machine.queue({ text: '排队一' })
    await rig.machine.queue({ text: '排队二' })
    hasModel = false
    await promise
    await rig.machine.whenSettled()
    expect(labels(rig.frames).slice(-2)).toEqual(['turn.failed:t_2', 'turn.failed:t_3'])
    for (const frame of rig.frames.slice(-2)) {
      expect(frame.type === 'turn.failed' && frame.payload.error).toEqual({
        code: 'UNPROCESSABLE_NO_MODEL',
        message: 'no model configured for session',
      })
    }
    expect(rig.machine.status).toBe('idle')
  })

  it('R33: a throwing system-prompt render fails the turn and the session returns to idle', async () => {
    const rig = createTestMachine({
      scripts: [{ steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
      systemPrompt: () => {
        throw new Error('prompt renderer exploded')
      },
    })
    const outcome = await rig.machine.start({ text: '你好' })
    expect(outcome).toMatchObject({
      turnId: 't_1',
      status: 'failed',
      error: { code: 'UPSTREAM_ERROR', message: 'prompt renderer exploded' },
    })
    expect(labels(rig.frames)).toEqual(['turn.started:t_1', 'turn.failed:t_1'])
    expect(rig.machine.status).toBe('idle')
    expect(rig.machine.activeTurnId).toBeNull()
  })

  it('a throwing terminal observer does not strand the queued items', async () => {
    const outcomes: string[] = []
    let terminalThrows = true
    const rig = createTestMachine({
      scripts: [{ steps: [{ event: { type: 'finish', reason: 'stop' } }] }, { steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
    })
    const machine = new TurnMachine({
      sessionId: 's_1',
      clock: rig.clock,
      chat: rig.chat,
      runner: rig.runner,
      onFrame: (frame) => {
        rig.frames.push(frame)
      },
      resolveModel: () => ({ modelId: 'test-model', contextWindow: 200000 }),
      onTurnTerminal: (outcome) => {
        outcomes.push(`${outcome.turnId}:${outcome.status}`)
        if (terminalThrows) {
          terminalThrows = false
          throw new Error('observer exploded')
        }
      },
    })
    const first = machine.start({ text: '起点' })
    await machine.queue({ text: '接力' })
    await first
    await machine.whenSettled()
    expect(outcomes).toEqual(['t_1:completed', 't_2:completed'])
    expect(labels(rig.frames).at(-1)).toBe('turn.completed:t_2')
    expect(machine.status).toBe('idle')
  })
})

describe('round-limit history (S-01 R9, code review 2026-12-13)', () => {
  it('R9: the tripping step leaves no tool_call without a result in the working history', async () => {
    const step = (callId: string): ScriptedStream => ({
      steps: [
        { event: { type: 'text.delta', delta: '还在查' } },
        { event: { type: 'tool_call.begin', callId, name: 'read' } },
        { event: { type: 'tool_call.delta', callId, argumentsDelta: '{"path":"a.ts"}' } },
        { event: { type: 'tool_call.end', callId } },
        { event: { type: 'finish', reason: 'tool_calls' } },
      ],
    })
    const rig = createTestMachine({
      maxToolRounds: 2,
      scripts: [step('c_1'), step('c_2'), step('c_3'), { steps: [{ event: { type: 'finish', reason: 'stop' } }] }],
    })
    const first = await rig.machine.start({ text: '循环调用工具' })
    expect(first.status).toBe('failed')
    await rig.machine.start({ text: '继续' })
    const next = rig.chat.requests[3]
    expect(next).toBeDefined()
    const messages = next?.messages ?? []
    // Same shape a reload rebuilds (`historyFromState`: the step's message
    // parts with no activity entries replay as a final text step).
    expect(messages.slice(-2)).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: '还在查' }] },
      { role: 'user', content: [{ type: 'text', text: '继续' }] },
    ])
    expect(JSON.stringify(messages)).not.toContain('c_3')
    for (const [index, message] of messages.entries()) {
      for (const part of message.content) {
        if (part.type !== 'tool_call') continue
        const result = messages.slice(index + 1).find((candidate) =>
          candidate.role === 'tool' && candidate.content.some((piece) => piece.type === 'tool_result' && piece.callId === part.callId),
        )
        expect(result, `tool_call ${part.callId} has a result`).toBeDefined()
      }
    }
  })
})
