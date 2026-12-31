import { z } from 'zod'
import { describe, expect, it } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'
import type { Event } from '@infinia/v2-protocol'

import { snapshotToChatTools, ToolRegistry } from '../tools/index.js'
import { FakeToolRunner, waitFor } from '../turn/testing.js'
import type { ScriptedStream } from '../turn/testing.js'
import {
  createRig,
  e7FramesWithModel,
  ofType,
  plainScript,
  seed,
  toolScript,
  T0_MS,
} from './orchestrator-rig.js'
import { e2Frames, e7Frames, e8Frames, tsAt } from './testing.js'

/**
 * Session orchestration: startup recovery (S-04 R10, S-01 R15), fork, the
 * edit-and-resend examples (S-01 E15–E17), the approval negotiation (S-03)
 * and the compaction record (S-05/S-04 R16).
 */

describe('SessionService recovery (S-04 R10/E8, S-01 R15)', () => {
  it('attach closes a dangling turn, keeps seq monotonic and can start right away', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    await seed(rig, e8Frames())
    const state = await rig.service.attach('s_1')
    expect(state.status).toBe('idle')
    expect(state.openTurnIds).toEqual([])
    expect(state.lastSeq).toBe(9)
    const closure = (await rig.logs.replay('s_1', 8)).at(-1)
    expect(closure).toMatchObject({ seq: 9, type: 'turn.cancelled', turnId: 't_1' })
    await rig.service.update('s_1', { model: 'test-model' })
    const started = await rig.service.startTurn('s_1', { text: '重启后的回合' })
    expect(started.turnId).toBe('t_2')
    await started.done
    // R27〔2026-12-03 补〕: the untitled session's auto-title patch takes seq 11.
    const titled = rig.published.find((event) => event.type === 'session.updated' && 'title' in event.payload.patch)
    expect(titled).toMatchObject({ seq: 11, payload: { patch: { title: '重启后的回合' } } })
    const reopened = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_2')
    expect(reopened).toMatchObject({ seq: 12, type: 'turn.started' })
  })

  it('R15: a restored queue continues with the smallest position and reuses its turn id', async () => {
    const rig = await createRig({
      scripts: [plainScript(T0_MS + 100), plainScript(T0_MS + 200)],
    })
    const frames: Event[] = [
      ...e2Frames(),
      {
        seq: 8,
        ts: tsAt(8),
        sessionId: 's_1',
        turnId: 't_2',
        type: 'turn.queued',
        payload: { turnId: 't_2', position: 1, text: '排队一' },
      },
      {
        seq: 9,
        ts: tsAt(9),
        sessionId: 's_1',
        turnId: 't_3',
        type: 'turn.queued',
        payload: { turnId: 't_3', position: 2, text: '排队二' },
      },
      {
        seq: 10,
        ts: tsAt(10),
        sessionId: 's_1',
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { model: 'test-model' } },
      },
    ]
    await seed(rig, frames)
    await rig.service.attach('s_1')
    // The seeded t_1 completion is not re-published; the restored t_2 and t_3 are.
    await waitFor(() => ofType(rig.published, 'turn.completed').length === 2)
    const second = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_2')
    expect(second).toMatchObject({ payload: { turnId: 't_2', input: { text: '排队一' } } })
    const third = rig.published.find((event) => event.type === 'turn.started' && event.turnId === 't_3')
    expect(third).toMatchObject({ payload: { turnId: 't_3', input: { text: '排队二' } } })
    expect(rig.service.get('s_1').queue).toEqual([])
  })

  it('S-04 E4/R19: a forked session closes its dangling turn and can start a new one', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    await seed(rig, e2Frames())
    const forked = await rig.service.fork('s_1', 4)
    expect(forked.status).toBe('idle')
    const copied = await rig.logs.replay(forked.id, 0)
    expect(copied).toHaveLength(5)
    expect(copied.at(-1)).toMatchObject({ seq: 5, type: 'turn.cancelled', turnId: 't_1' })
    await rig.service.update(forked.id, { model: 'test-model' })
    const started = await rig.service.startTurn(forked.id, { text: '分叉后的新回合' })
    expect(started.turnId).toBe('t_2')
    await started.done
    // R27〔2026-12-03 补〕: the fork carries no title, so the auto-title patch
    // lands at seq 7 and turn.started follows at seq 8.
    const replayed = await rig.logs.replay(forked.id, 6)
    expect(replayed[0]).toMatchObject({ seq: 7, type: 'session.updated', payload: { patch: { title: '分叉后的新回合' } } })
    expect(replayed[1]).toMatchObject({
      seq: 8,
      type: 'turn.started',
      payload: { turnId: 't_2', input: { text: '分叉后的新回合' } },
    })
  })

  it('seeds turn ids past the restored log on a fresh session with prior turns', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    await seed(rig, e7Frames())
    await rig.service.attach('s_1')
    await rig.service.update('s_1', { model: 'test-model' })
    const started = await rig.service.startTurn('s_1', { text: '新回合' })
    // The restored log knows t_1 and t_3, so the next id is t_4 (E15's shape).
    expect(started.turnId).toBe('t_4')
    await started.done
  })
})

describe('SessionService edit-and-resend (S-01 R20/R21, E15–E17)', () => {
  it('E15: rewinds before the target turn and appends marker + new turn.started', async () => {
    const rig = await createRig({ scripts: [plainScript(T0_MS + 100)] })
    await seed(rig, e7FramesWithModel())
    await rig.service.attach('s_1')
    const started = await rig.service.editAndResend('s_1', 't_3', { text: '新问题' })
    expect(started.turnId).toBe('t_4')
    expect(started.status).toBe('running')
    await started.done
    const marker = rig.published.find((event) => event.type === 'session.updated' && 'rewoundToSeq' in (event.payload as { patch: Record<string, unknown> }).patch)
    expect(marker).toEqual({
      seq: 31,
      ts: expect.any(String),
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { rewoundToSeq: 11 } },
    })
    const opened = rig.published.find(
      (event) => event.type === 'turn.started' && event.turnId === 't_4',
    )
    expect(opened).toEqual({
      seq: 32,
      ts: expect.any(String),
      sessionId: 's_1',
      turnId: 't_4',
      type: 'turn.started',
      // R42 补〔2026-12-30 · 安全审查〕: the edit-resend input normalizes to origin user.
      payload: { turnId: 't_4', input: { text: '新问题', origin: 'user' } },
    })
    const timeline = rig.service.get('s_1').timeline
    expect(timeline.filter((entry) => entry.kind === 'user')).toEqual([
      { kind: 'user', turnId: 't_4', text: '新问题', ts: expect.any(String) },
    ])
    // The counter keeps rising from 32 once the new turn's own frames land.
    await rig.service.update('s_1', { title: 'x' })
    const next = rig.published.at(-1)
    expect(next?.seq).toBeGreaterThan(32)
    expect(await rig.logs.replay('s_1', next?.seq ?? 0)).toEqual([])
  })

  it('E16: an active turn blocks edit-and-resend with SESSION_BUSY and no truncation', async () => {
    const runner = new FakeToolRunner(new FakeClock(T0_MS), [{ hold: true }])
    const rig = await createRig({
      runner,
      scripts: [toolScript(T0_MS + 100, 'c_1'), plainScript(T0_MS + 500)],
    })
    await seed(rig, e7FramesWithModel())
    await rig.service.attach('s_1')
    const started = await rig.service.startTurn('s_1', { text: '进行中' })
    await waitFor(() => runner.calls.length === 1)
    await expect(rig.service.editAndResend('s_1', 't_3', { text: '新问题' })).rejects.toMatchObject({
      code: 'SESSION_BUSY',
    })
    expect(rig.service.get('s_1').status).toBe('running')
    // The target frame is still in the log — nothing was truncated.
    expect(rig.store.rawLog('s_1')).toContain('"seq":12')
    runner.release()
    await started.done
    expect(
      ofType(rig.published, 'session.updated').some(
        (event) => 'rewoundToSeq' in event.payload.patch,
      ),
    ).toBe(false)
  })

  it('E17: no user input to rewind is UNPROCESSABLE_REWIND_TARGET and leaves the log alone', async () => {
    const rig = await createRig({ generateId: () => 's_1' })
    await rig.service.createSession()
    await expect(rig.service.editAndResend('s_1', 't_1', { text: '新问题' })).rejects.toMatchObject({
      code: 'UNPROCESSABLE_REWIND_TARGET',
    })
    expect(rig.service.get('s_1').lastSeq).toBe(1)
    const rig2 = await createRig()
    await seed(rig2, e7Frames())
    await rig2.service.attach('s_1')
    await expect(rig2.service.editAndResend('s_1', 't_missing', { text: '新问题' })).rejects.toMatchObject({
      code: 'UNPROCESSABLE_REWIND_TARGET',
    })
    expect(rig2.service.get('s_1').lastSeq).toBe(30)
  })
})

describe('SessionService approvals (S-01 R7, S-03, E13/E14)', () => {
  function approvalRegistry(): { registry: ToolRegistry; tools: ReturnType<typeof snapshotToChatTools> } {
    const registry = new ToolRegistry()
    registry.register({
      name: 'run-command',
      description: 'Run a shell command in the workspace.',
      inputSchema: z.object({ command: z.string() }),
      capability: { effect: 'execute', scope: 'workspace' },
      execute: async () => ({ ok: true, output: 'ok' }),
      target: (input) => input.command,
    })
    return { registry, tools: snapshotToChatTools(registry.snapshot()) }
  }

  const askScript = (startAt: number, callId: string): ScriptedStream => ({
    startAt,
    steps: [
      { at: startAt, event: { type: 'tool_call.begin', callId, name: 'run-command' } },
      { at: startAt, event: { type: 'tool_call.delta', callId, argumentsDelta: '{"command":"npm test"}' } },
      { at: startAt, event: { type: 'tool_call.end', callId } },
      { at: startAt, event: { type: 'finish', reason: 'tool_calls' } },
    ],
  })

  const textScript = (startAt: number): ScriptedStream => ({
    startAt,
    steps: [
      { at: startAt, event: { type: 'text.delta', delta: '搞定' } },
      { at: startAt, event: { type: 'finish', reason: 'stop' } },
    ],
  })

  async function approvalRig(options?: { approvalTimeoutMs?: number }): ReturnType<typeof createRig> {
    const { registry, tools } = approvalRegistry()
    return createRig({
      registry,
      tools,
      scripts: [askScript(T0_MS + 100, 'c_1'), textScript(T0_MS + 200)],
      catalog: [{ id: 'test-model', contextWindow: 200000, maxOutput: 4096 }],
      ...(options ?? {}),
    })
  }

  async function askSession(rig: Awaited<ReturnType<typeof createRig>>): Promise<string> {
    const sessionId = await rig.service.createSession().then((state) => state.id)
    await rig.service.update(sessionId, {
      model: 'test-model',
      sandbox: 'workspace-write',
      approvalPolicy: 'on-request',
    })
    return sessionId
  }

  it('E13: resolveApproval lets the awaiting turn continue', async () => {
    const rig = await approvalRig()
    const sessionId = await askSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '跑测试' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    expect(ofType(rig.published, 'approval.requested')[0]?.payload).toMatchObject({
      approvalId: 'a_1',
      callId: 'c_1',
      command: 'npm test',
      options: ['allow-once', 'allow-always', 'deny'],
    })
    expect(rig.service.get(sessionId).status).toBe('awaiting-approval')
    expect(rig.service.resolveApproval('a_1', 'allow-once')).toBe(true)
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(ofType(rig.published, 'approval.resolved')[0]?.payload).toMatchObject({
      approvalId: 'a_1',
      decision: 'allow-once',
      by: 'user',
    })
    expect(ofType(rig.published, 'tool.call.completed')).toHaveLength(1)
    expect(ofType(rig.published, 'tool.call.failed')).toHaveLength(0)
    expect(rig.service.get(sessionId).status).toBe('idle')
  })

  it('fail-closed: with nobody deciding, the deadline resolves deny and the turn continues', async () => {
    const rig = await approvalRig({ approvalTimeoutMs: 1000 })
    const sessionId = await askSession(rig)
    const started = await rig.service.startTurn(sessionId, { text: '跑测试' })
    await waitFor(() => ofType(rig.published, 'approval.requested').length === 1)
    rig.clock.advance(1000)
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    expect(ofType(rig.published, 'approval.resolved')[0]?.payload).toEqual({
      approvalId: 'a_1',
      decision: 'deny',
      by: 'timeout',
    })
    expect(ofType(rig.published, 'tool.call.failed')[0]?.payload.error).toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(ofType(rig.published, 'turn.failed')).toHaveLength(0)
  })

  it('resolving an unknown approval is APPROVAL_NOT_FOUND', async () => {
    const rig = await approvalRig()
    expect(() => rig.service.resolveApproval('a_missing', 'allow-once')).toThrowError(
      expect.objectContaining({ code: 'APPROVAL_NOT_FOUND' }),
    )
  })
})

describe('SessionService compaction loop (S-05 R15–R19, S-04 R16)', () => {
  it('the in-turn checkpoint injects the summary and appends context.compacted; history frames stay', async () => {
    const summaryText = [
      '## Goal',
      '- 总结此前的工作',
      '## Decisions',
      '- 维持本地优先',
      '## Facts',
      '- 已完成三个回合',
      '## Open items',
      '- 继续下一回合',
    ].join('\n')
    // Budget 900, threshold 720: the six seeded 70-CJK messages plus the new
    // user text estimate to ~860 with 3 foldable; after compaction the
    // estimate (~530) stays below the threshold, so the turn proceeds.
    const rig = await createRig({
      scripts: [
        {
          startAt: T0_MS + 100,
          steps: [
            { at: T0_MS + 100, event: { type: 'text.delta', delta: summaryText } },
            { at: T0_MS + 100, event: { type: 'finish', reason: 'stop' } },
          ],
        },
        {
          startAt: T0_MS + 200,
          steps: [
            { at: T0_MS + 200, event: { type: 'text.delta', delta: '汉'.repeat(80) } },
            { at: T0_MS + 200, event: { type: 'finish', reason: 'stop' } },
          ],
        },
      ],
      catalog: [{ id: 'test-model', contextWindow: 1000, maxOutput: 100 }],
    })
    const frames: Event[] = [
      { seq: 1, ts: tsAt(0), sessionId: 's_1', turnId: null, type: 'session.created', payload: { sessionId: 's_1' } },
    ]
    let seq = 1
    for (const index of [1, 2, 3]) {
      const turnId = `t_${index}`
      const messageId = `m_${index}`
      frames.push({ seq: ++seq, ts: tsAt(seq), sessionId: 's_1', turnId, type: 'turn.started', payload: { turnId, input: { text: `第${index}回合${'汉'.repeat(60)}` } } })
      frames.push({ seq: ++seq, ts: tsAt(seq), sessionId: 's_1', turnId, type: 'message.started', payload: { messageId, part: 'text' } })
      frames.push({ seq: ++seq, ts: tsAt(seq), sessionId: 's_1', turnId, type: 'message.delta', payload: { messageId, part: 'text', text: `回答${index}${'汉'.repeat(60)}` } })
      frames.push({ seq: ++seq, ts: tsAt(seq), sessionId: 's_1', turnId, type: 'message.completed', payload: { messageId, part: 'text', durationMs: 10 } })
      frames.push({ seq: ++seq, ts: tsAt(seq), sessionId: 's_1', turnId, type: 'turn.completed', payload: { turnId, usage: { inputTokens: 40, outputTokens: 10 }, durationMs: 20 } })
    }
    await seed(rig, frames)
    await rig.service.attach('s_1')
    await rig.service.update('s_1', { model: 'test-model' })
    const started = await rig.service.startTurn('s_1', { text: '再问一句' })
    const outcome = await started.done
    expect(outcome.status).toBe('completed')
    await waitFor(() => rig.service.get('s_1').lastCompaction !== null)
    const compacted = ofType(rig.published, 'context.compacted')
    expect(compacted).toHaveLength(1)
    expect(compacted[0]?.payload).toEqual({ summary: summaryText, droppedMessages: 3 })
    // The summary request ran first, then the round whose first message is the summary.
    expect(rig.chat.requests).toHaveLength(2)
    expect(rig.chat.requests[0]?.messages).toHaveLength(1)
    const roundFirst = rig.chat.requests[1]?.messages[0]?.content[0]
    expect(roundFirst).toEqual({ type: 'text', text: expect.stringContaining('Session summary of earlier context:') })
    // R16/S-04: history frames stay; the record is a plain appended frame.
    expect(compacted[0]?.seq).toBeGreaterThan(16)
    expect(rig.service.get('s_1').lastSeq).toBeGreaterThan(compacted[0]?.seq ?? 0)
    expect(rig.store.rawLog('s_1')).toContain('turn.started')
  })
})
