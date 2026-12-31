import { describe, expect, it } from 'vitest'

import { TurnError } from './errors.js'
import { createTestMachine, TURN_TEST_EPOCH } from './testing.js'

const T0 = TURN_TEST_EPOCH
const iso = (ms: number): string => new Date(ms).toISOString()

describe('TurnMachine plain rounds (S-01 E1–E4, R3)', () => {
  it('E1: idle start emits turn.started verbatim and occupies the session', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 100,
          steps: [
            { at: T0 + 100, event: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
            { at: T0 + 100, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
    })
    const promise = rig.machine.start({ text: '帮我看看这个仓库的结构' })
    expect(rig.frames[0]).toEqual({
      ts: iso(T0),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '帮我看看这个仓库的结构', origin: 'user' } },
    })
    expect(rig.machine.status).toBe('running')
    const outcome = await promise
    expect(outcome.status).toBe('completed')
    expect(rig.machine.status).toBe('idle')
  })

  it('E2: attachments and mentions are carried through verbatim', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          steps: [{ event: { type: 'finish', reason: 'stop' } }],
        },
      ],
    })
    await rig.machine.start({
      text: '总结这份文档',
      attachments: [{ id: 'at_1', name: 'spec.md', mediaType: 'text/markdown' }],
      mentions: ['@file:README.md'],
    })
    expect(rig.frames[0]?.type).toBe('turn.started')
    expect(rig.frames[0]?.payload).toEqual({
      turnId: 't_1',
      input: {
        text: '总结这份文档',
        attachments: [{ id: 'at_1', name: 'spec.md', mediaType: 'text/markdown' }],
        mentions: ['@file:README.md'],
        // R42 补〔2026-12-30 · 安全审查〕: the machine normalizes the absent
        // origin to `user` before publishing (only the wake writes notification).
        origin: 'user',
      },
    })
  })

  it('E3: plain text round — exact frame sequence, durations and usage', async () => {
    const rig = createTestMachine({
      scripts: [
        {
          startAt: T0 + 200,
          steps: [
            { at: T0 + 400, event: { type: 'text.delta', delta: '这个仓库是' } },
            { at: T0 + 900, event: { type: 'text.delta', delta: '一个本地优先的工作台。' } },
            { at: T0 + 1400, event: { type: 'usage', usage: { inputTokens: 120, outputTokens: 45 } } },
            { at: T0 + 1400, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
    })
    const outcome = await rig.machine.start({ text: '帮我看看这个仓库的结构' })
    expect(outcome).toEqual({
      turnId: 't_1',
      status: 'completed',
      usage: { inputTokens: 120, outputTokens: 45 },
      durationMs: 1400,
    })
    expect(rig.frames).toEqual([
      {
        ts: iso(T0),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'turn.started',
        payload: { turnId: 't_1', input: { text: '帮我看看这个仓库的结构', origin: 'user' } },
      },
      {
        ts: iso(T0 + 200),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'message.started',
        payload: { messageId: 'm_1', part: 'text' },
      },
      {
        ts: iso(T0 + 400),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'message.delta',
        payload: { messageId: 'm_1', part: 'text', text: '这个仓库是' },
      },
      {
        ts: iso(T0 + 900),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'message.delta',
        payload: { messageId: 'm_1', part: 'text', text: '一个本地优先的工作台。' },
      },
      {
        ts: iso(T0 + 1400),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'message.completed',
        payload: { messageId: 'm_1', part: 'text', durationMs: 1200 },
      },
      {
        ts: iso(T0 + 1400),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'usage.updated',
        payload: { inputTokens: 120, outputTokens: 45, contextWindow: 200000 },
      },
      {
        ts: iso(T0 + 1400),
        sessionId: 's_1',
        turnId: 't_1',
        type: 'turn.completed',
        payload: { turnId: 't_1', usage: { inputTokens: 120, outputTokens: 45 }, durationMs: 1400 },
      },
    ])
    expect(rig.machine.status).toBe('idle')
  })

  it('E4: start while busy throws SESSION_BUSY and leaves no frames', async () => {
    const rig = createTestMachine({
      scripts: [{ steps: [{ holdUntilAbort: true }] }],
    })
    const promise = rig.machine.start({ text: '第一条' })
    let caught: unknown
    try {
      rig.machine.start({ text: '再来一条' })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(TurnError)
    expect(caught instanceof TurnError && caught.code).toBe('SESSION_BUSY')
    expect(rig.frames).toHaveLength(1)
    rig.machine.cancel()
    await promise
  })

  it('R3: no resolvable model fails before turn.started with UNPROCESSABLE_NO_MODEL', () => {
    const rig = createTestMachine({ resolveModel: () => null })
    let caught: unknown
    try {
      rig.machine.start({ text: '你好' })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(TurnError)
    expect(caught instanceof TurnError && caught.code).toBe('UNPROCESSABLE_NO_MODEL')
    expect(rig.frames).toEqual([])
    expect(rig.machine.status).toBe('idle')
  })
})
