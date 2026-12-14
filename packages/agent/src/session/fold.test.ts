import { describe, expect, it } from 'vitest'

import type { Event } from '@infinia/v2-protocol'

import { e15Frames, e2Frames, e3ApprovalRequested, e3ApprovalResolved, tsAt } from './testing.js'
import { SessionError } from './errors.js'
import { fold, foldEvent, initialState } from './fold.js'

describe('fold (S-04 R8, examples E2/E3/E15)', () => {
  it('E2: folds the seven-frame log into the completed state', () => {
    const state = fold(e2Frames())
    expect(state.status).toBe('idle')
    expect(state.turnId).toBeNull()
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    expect(state.lastSeq).toBe(7)
    expect(state.timeline).toEqual([
      { kind: 'user', turnId: 't_1', text: '总结这份文档', ts: '2026-12-02T08:00:01.000Z' },
      { kind: 'message', messageId: 'm_1', ts: '2026-12-02T08:00:01.100Z' },
    ])
    expect(state.parts).toEqual([
      {
        messageId: 'm_1',
        part: 'text',
        text: '好的，共三段。',
        done: true,
        startedAt: '2026-12-02T08:00:01.100Z',
        endedAt: '2026-12-02T08:00:02.200Z',
        durationMs: 1200,
      },
    ])
    expect(state.turnDurations['t_1']).toBe(1400)
    expect(state.createdAt).toBe('2026-12-02T08:00:00.000Z')
    expect(state.updatedAt).toBe('2026-12-02T08:00:02.400Z')
  })

  it('E3: an approval moves the status to awaiting-approval and back', () => {
    const asked = fold([...e2Frames(), e3ApprovalRequested()])
    expect(asked.status).toBe('awaiting-approval')
    expect(asked.approvals).toHaveLength(1)
    expect(asked.approvals[0]?.decision).toBeNull()
    const resolved = fold([...e2Frames(), e3ApprovalRequested(), e3ApprovalResolved()])
    expect(resolved.status).toBe('running')
    expect(resolved.approvals[0]).toMatchObject({ decision: 'allow-once', by: 'user' })
  })

  it('E15: usage.updated replaces and file.changed accumulates per path', () => {
    let state = fold(e2Frames())
    for (const frame of e15Frames()) {
      state = foldEvent(state, frame)
    }
    expect(state.usage).toEqual({ inputTokens: 200, outputTokens: 80 })
    expect(state.contextWindow).toBe(128000)
    expect(state.fileChanges).toEqual([
      { path: 'src/a.ts', kind: 'removed', additions: 0, deletions: 0 },
    ])
  })

  it('E15 intermediate: accumulation before the removed reset', () => {
    const frames = e15Frames()
    let state = foldEvent(fold(e2Frames()), frames[0] as Event)
    state = foldEvent(state, frames[1] as Event)
    expect(state.fileChanges).toEqual([
      { path: 'src/a.ts', kind: 'modified', additions: 12, deletions: 3 },
    ])
    state = foldEvent(state, frames[2] as Event)
    expect(state.fileChanges).toEqual([
      { path: 'src/a.ts', kind: 'modified', additions: 13, deletions: 3 },
    ])
  })
})

describe('fold rules (S-04 R8 table)', () => {
  it('R20: turn.completed accumulates, usage.updated replaces', () => {
    const created = e2Frames()[0] as Event
    const turn = (turnId: string, seq: number, input: number, output: number): Event => ({
      seq,
      ts: tsAt(seq),
      sessionId: 's_1',
      turnId,
      type: 'turn.completed',
      payload: { turnId, usage: { inputTokens: input, outputTokens: output } },
    })
    let state = foldEvent(initialState(), created)
    state = foldEvent(state, turn('t_1', 2, 10, 5))
    state = foldEvent(state, turn('t_2', 3, 30, 5))
    expect(state.usage).toEqual({ inputTokens: 40, outputTokens: 10 })
    state = foldEvent(state, e15Frames()[0] as Event)
    expect(state.usage).toEqual({ inputTokens: 200, outputTokens: 80 })
  })

  it('R19: breakdowns sum across rounds and pass through usage.updated', () => {
    const created = e2Frames()[0] as Event
    const completed = (
      turnId: string,
      seq: number,
      usage: Extract<Event, { type: 'turn.completed' }>['payload']['usage'],
    ): Event => ({
      seq,
      ts: tsAt(seq),
      sessionId: 's_1',
      turnId,
      type: 'turn.completed',
      payload: { turnId, usage },
    })
    let state = foldEvent(initialState(), created)
    // Two rounds reporting both breakdowns → optional sums.
    state = foldEvent(state, completed('t_1', 2, { inputTokens: 10, outputTokens: 5, cachedInputTokens: 8, reasoningTokens: 2 }))
    state = foldEvent(state, completed('t_2', 3, { inputTokens: 30, outputTokens: 5, cachedInputTokens: 22, reasoningTokens: 3 }))
    expect(state.usage).toEqual({ inputTokens: 40, outputTokens: 10, cachedInputTokens: 30, reasoningTokens: 5 })
    // A round without breakdowns sums only the defined values: totals survive.
    state = foldEvent(state, completed('t_3', 4, { inputTokens: 10, outputTokens: 5 }))
    expect(state.usage).toEqual({ inputTokens: 50, outputTokens: 15, cachedInputTokens: 30, reasoningTokens: 5 })
    // usage.updated replaces wholesale; none reported → fields stay undefined.
    state = foldEvent(state, e15Frames()[0] as Event)
    expect(state.usage).toEqual({ inputTokens: 200, outputTokens: 80 })
    // …and a cumulative payload that carries the fields passes them through.
    const carried: Event = {
      seq: 12,
      ts: tsAt(12),
      sessionId: 's_1',
      turnId: null,
      type: 'usage.updated',
      payload: { inputTokens: 300, outputTokens: 90, contextWindow: 128000, cachedInputTokens: 260, reasoningTokens: 12 },
    }
    state = foldEvent(state, carried)
    expect(state.usage).toEqual({ inputTokens: 300, outputTokens: 90, cachedInputTokens: 260, reasoningTokens: 12 })
    expect(state.contextWindow).toBe(128000)
  })

  it('R8: turn.queued upserts by turnId, re-sorting by position; turn.started dequeues', () => {
    const queued = (turnId: string, position: number, seq: number): Event => ({
      seq,
      ts: tsAt(seq),
      sessionId: 's_1',
      turnId,
      type: 'turn.queued',
      payload: { turnId, position, text: `文本 ${turnId}` },
    })
    let state = fold(e2Frames())
    state = foldEvent(state, queued('t_2', 1, 8))
    state = foldEvent(state, queued('t_3', 2, 9))
    state = foldEvent(state, queued('t_2', 3, 10))
    expect(state.queue).toEqual([
      { turnId: 't_3', position: 2, text: '文本 t_3' },
      { turnId: 't_2', position: 3, text: '文本 t_2' },
    ])
    state = foldEvent(state, {
      seq: 11,
      ts: tsAt(11),
      sessionId: 's_1',
      turnId: 't_2',
      type: 'turn.started',
      payload: { turnId: 't_2' },
    })
    expect(state.queue).toEqual([{ turnId: 't_3', position: 2, text: '文本 t_3' }])
    expect(state.status).toBe('running')
    expect(state.turnId).toBe('t_2')
  })

  it('R8: question.asked/answered track the pending question', () => {
    const asked: Event = {
      seq: 8,
      ts: tsAt(8),
      sessionId: 's_1',
      turnId: 't_1',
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
    let state = foldEvent(fold(e2Frames()), asked)
    expect(state.pendingQuestion?.id).toBe('q_1')
    expect(state.questions).toHaveLength(1)
    state = foldEvent(state, {
      seq: 9,
      ts: tsAt(9),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'question.answered',
      payload: { questionId: 'q_1', answer: { choiceIds: ['c1'] } },
    })
    expect(state.pendingQuestion).toBeNull()
    expect(state.questions[0]?.answer).toEqual({ choiceIds: ['c1'] })
    expect(state.questions[0]?.answeredAt).toBe(tsAt(9))
  })

  it('R37〔2026-12-03 补〕: every turn terminal frame closes the pending question', () => {
    const asked: Event = {
      seq: 8,
      ts: tsAt(8),
      sessionId: 's_1',
      turnId: 't_1',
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
    const base = { seq: 9, ts: tsAt(9), sessionId: 's_1', turnId: 't_1' }
    const terminalFrames: Array<[Event, string]> = [
      [{ ...base, type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 1 }, durationMs: 5 } }, 'turn.completed'],
      [{ ...base, type: 'turn.failed', payload: { turnId: 't_1', error: { code: 'UPSTREAM_ERROR', message: 'boom' } } }, 'turn.failed'],
      [{ ...base, type: 'turn.cancelled', payload: { turnId: 't_1' } }, 'turn.cancelled'],
    ]
    for (const [terminal, type] of terminalFrames) {
      const state = foldEvent(foldEvent(fold(e2Frames()), asked), terminal)
      expect(state.pendingQuestion, type).toBeNull()
      expect(state.status, type).toBe('idle')
      // The asked record itself stays in the questions list (history, not pending).
      expect(state.questions).toHaveLength(1)
    }
  })

  it('R8: tool.call lifecycle updates the activity item and timeline', () => {
    const call = (type: 'tool.call.created' | 'tool.call.running', seq: number): Event => ({
      seq,
      ts: tsAt(seq),
      sessionId: 's_1',
      turnId: 't_1',
      type,
      payload: { callId: 'c_9', tool: 'read-file', effect: 'read', target: 'a.ts' },
    })
    let state = foldEvent(fold(e2Frames()), call('tool.call.created', 8))
    state = foldEvent(state, call('tool.call.running', 9))
    expect(state.activity[0]).toMatchObject({ callId: 'c_9', status: 'running' })
    expect(state.timeline[2]).toEqual({ kind: 'activity', callId: 'c_9', ts: tsAt(8) })
    state = foldEvent(state, {
      seq: 10,
      ts: tsAt(10),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'tool.call.completed',
      payload: { callId: 'c_9', tool: 'read-file', effect: 'read', target: 'a.ts', durationMs: 15, summary: 'ok', output: { size: 1 } },
    })
    expect(state.activity[0]).toMatchObject({
      status: 'completed',
      durationMs: 15,
      summary: 'ok',
      output: { size: 1 },
    })
    state = foldEvent(state, {
      seq: 11,
      ts: tsAt(11),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'turn.failed',
      payload: { turnId: 't_1', error: { code: 'TOOL_FAILED', message: 'boom' } },
    })
    expect(state.status).toBe('idle')
    expect(state.lastError).toEqual({ code: 'TOOL_FAILED', message: 'boom' })
  })

  it('R8: context.compacted, run.*, notification.created and mcp.server.updated fold into views without touching status', () => {
    let state = fold(e2Frames())
    state = foldEvent(state, {
      seq: 8,
      ts: tsAt(8),
      sessionId: 's_1',
      turnId: 't_1',
      type: 'context.compacted',
      payload: { summary: '摘要', droppedMessages: 2 },
    })
    state = foldEvent(state, {
      seq: 9,
      ts: tsAt(9),
      sessionId: 's_1',
      turnId: null,
      type: 'run.updated',
      payload: { runId: 'r_1', status: 'running', currentStep: 'step-2' },
    })
    state = foldEvent(state, {
      seq: 10,
      ts: tsAt(10),
      sessionId: 's_1',
      turnId: null,
      type: 'run.step.updated',
      payload: { runId: 'r_1', stepId: 'step-1', status: 'done', output: 42 },
    })
    state = foldEvent(state, {
      seq: 11,
      ts: tsAt(11),
      sessionId: 's_1',
      turnId: null,
      type: 'notification.created',
      payload: { notificationId: 'n_1', level: 'info', title: '完成', body: '正文' },
    })
    state = foldEvent(state, {
      seq: 12,
      ts: tsAt(12),
      sessionId: 's_1',
      turnId: null,
      type: 'mcp.server.updated',
      payload: { serverId: 'srv', status: 'connected' },
    })
    expect(state.status).toBe('idle')
    expect(state.lastCompaction).toEqual({ summary: '摘要', droppedMessages: 2 })
    expect(state.runs).toEqual([
      {
        runId: 'r_1',
        status: 'running',
        currentStep: 'step-2',
        steps: [{ stepId: 'step-1', status: 'done', output: 42 }],
      },
    ])
    expect(state.notifications).toEqual([
      { notificationId: 'n_1', level: 'info', title: '完成', body: '正文', ts: tsAt(11) },
    ])
    expect(state.mcpServers).toEqual([{ serverId: 'srv', status: 'connected' }])
  })

  it('R8: patch.rewoundToSeq discards derived state but keeps session fields and usage', () => {
    const frames: Event[] = [
      ...e2Frames(),
      {
        seq: 8,
        ts: tsAt(8),
        sessionId: 's_1',
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { rewoundToSeq: 1, title: '保留标题' } },
      },
    ]
    const state = fold(frames)
    expect(state.timeline).toEqual([])
    expect(state.parts).toEqual([])
    expect(state.activity).toEqual([])
    expect(state.approvals).toEqual([])
    expect(state.questions).toEqual([])
    expect(state.queue).toEqual([])
    expect(state.lastCompaction).toBeNull()
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    expect(state.title).toBe('保留标题')
    expect(state.lastSeq).toBe(8)
  })

  it('R13/R14: patch.clearedAt clears derived state and keeps session fields plus usage', () => {
    const frames: Event[] = [
      ...e2Frames(),
      {
        seq: 8,
        ts: tsAt(8),
        sessionId: 's_1',
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { title: '周报' } },
      },
      {
        seq: 9,
        ts: tsAt(9),
        sessionId: 's_1',
        turnId: null,
        type: 'session.updated',
        payload: { sessionId: 's_1', patch: { clearedAt: tsAt(9) } },
      },
    ]
    const state = fold(frames)
    expect(state.status).toBe('idle')
    expect(state.title).toBe('周报')
    expect(state.usage).toEqual({ inputTokens: 120, outputTokens: 45 })
    expect(state.timeline).toEqual([])
    expect(state.queue).toEqual([])
    expect(state.approvals).toEqual([])
    expect(state.lastError).toBeNull()
  })

  it('R23: patch.reasoningEffort folds the enum and the explicit null, ignores junk', () => {
    const patchFrame = (seq: number, effort: unknown): Event => ({
      seq,
      ts: tsAt(seq),
      sessionId: 's_1',
      turnId: null,
      type: 'session.updated',
      payload: { sessionId: 's_1', patch: { reasoningEffort: effort } },
    })
    let state = initialState()
    state = foldEvent(state, patchFrame(1, 'high'))
    expect(state.reasoningEffort).toBe('high')
    // Explicit null writes the value back to the provider default (R23).
    state = foldEvent(state, patchFrame(2, null))
    expect(state.reasoningEffort).toBeNull()
    // Junk (values outside the enum) is ignored, as with `sandbox` (R23).
    state = foldEvent(state, patchFrame(3, 'extreme'))
    expect(state.reasoningEffort).toBeNull()
    state = foldEvent(state, patchFrame(4, 'low'))
    expect(state.reasoningEffort).toBe('low')
  })

  it('R8: session.deleted marks the resource deleted', () => {
    const state = fold([
      ...e2Frames(),
      {
        seq: 8,
        ts: tsAt(8),
        sessionId: 's_1',
        turnId: null,
        type: 'session.deleted',
        payload: { sessionId: 's_1' },
      },
    ])
    expect(state.deleted).toBe(true)
    expect(state.updatedAt).toBe(tsAt(8))
  })

  it('R8: a first frame other than session.created is log corruption', () => {
    const bad = e2Frames().slice(1)
    expect(() => fold(bad)).toThrowError(SessionError)
    try {
      fold(bad)
    } catch (err) {
      expect((err as SessionError).code).toBe('SESSION_LOG_CORRUPT')
    }
  })

  it('R7: a schema-invalid frame reports its line number', () => {
    const frames = e2Frames().slice()
    frames[3] = {
      seq: 4,
      ts: '2026-12-02T08:00:01.300Z',
      sessionId: 's_1',
      turnId: 't_1',
      type: 'message.delta',
      payload: { messageId: 'm_1' },
    } as unknown as Event
    try {
      fold(frames)
      expect.unreachable()
    } catch (err) {
      expect(err).toBeInstanceOf(SessionError)
      expect((err as SessionError).code).toBe('SESSION_LOG_CORRUPT')
      expect((err as SessionError).message).toBe('invalid frame at line 4')
    }
  })

  it('R7: a non-JSON object frame (store bypassing validation) reports its line number', () => {
    const frames = e2Frames().slice()
    frames[2] = { junk: true, line: 3 } as unknown as Event
    try {
      fold(frames)
      expect.unreachable()
    } catch (err) {
      expect((err as SessionError).message).toBe('invalid frame at line 3')
    }
  })
})
