import type { Event, SessionEventInput } from '@infinia/v2-protocol'

/**
 * Log fixtures lifted verbatim from spec S-04 examples (E1–E15). Shared by the
 * session tests and reusable for R1.6 orchestration tests.
 */

/** Base instant of the shared fake clock (S-04 公共夹具). */
export const T0 = '2026-12-02T08:00:00.000Z'
export const T0_MS = Date.parse(T0)

/** Strip `seq` so a frame can be handed to `StorePort.append`. */
export function frameInput(frame: Event): SessionEventInput {
  const { seq: _seq, ...rest } = frame
  return rest
}

/** ISO stamp `seq` seconds after the shared base — keeps fixtures readable. */
export function tsAt(seconds: number): string {
  return new Date(T0_MS + seconds * 1000).toISOString()
}

/** E1/E2: session.created plus one fully completed turn — 7 frames. */
export function e2Frames(sessionId = 's_1'): Event[] {
  return [
    {
      seq: 1,
      ts: T0,
      sessionId,
      turnId: null,
      type: 'session.created',
      payload: { sessionId },
    },
    {
      seq: 2,
      ts: '2026-12-02T08:00:01.000Z',
      sessionId,
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '总结这份文档' } },
    },
    {
      seq: 3,
      ts: '2026-12-02T08:00:01.100Z',
      sessionId,
      turnId: 't_1',
      type: 'message.started',
      payload: { messageId: 'm_1', part: 'text' },
    },
    {
      seq: 4,
      ts: '2026-12-02T08:00:01.300Z',
      sessionId,
      turnId: 't_1',
      type: 'message.delta',
      payload: { messageId: 'm_1', part: 'text', text: '好的，' },
    },
    {
      seq: 5,
      ts: '2026-12-02T08:00:01.800Z',
      sessionId,
      turnId: 't_1',
      type: 'message.delta',
      payload: { messageId: 'm_1', part: 'text', text: '共三段。' },
    },
    {
      seq: 6,
      ts: '2026-12-02T08:00:02.200Z',
      sessionId,
      turnId: 't_1',
      type: 'message.completed',
      payload: { messageId: 'm_1', part: 'text', durationMs: 1200 },
    },
    {
      seq: 7,
      ts: '2026-12-02T08:00:02.400Z',
      sessionId,
      turnId: 't_1',
      type: 'turn.completed',
      payload: { turnId: 't_1', usage: { inputTokens: 120, outputTokens: 45 }, durationMs: 1400 },
    },
  ]
}

/** E3 seq 8/9: an approval asked on `t_2` and its resolution. */
export function e3ApprovalRequested(sessionId = 's_1'): Event {
  return {
    seq: 8,
    ts: '2026-12-02T08:00:03.000Z',
    sessionId,
    turnId: 't_2',
    type: 'approval.requested',
    payload: {
      approvalId: 'a_1',
      callId: 'c_1',
      title: 'Run command',
      command: 'npm test',
      reason: 'execute/workspace requires approval',
      options: ['allow-once', 'allow-always', 'deny'],
    },
  }
}

export function e3ApprovalResolved(sessionId = 's_1'): Event {
  return {
    seq: 9,
    ts: '2026-12-02T08:00:04.000Z',
    sessionId,
    turnId: 't_2',
    type: 'approval.resolved',
    payload: { approvalId: 'a_1', decision: 'allow-once', by: 'user' },
  }
}

/** E15 seq 8..11: usage replacement and `file.changed` accumulation. */
export function e15Frames(sessionId = 's_1'): Event[] {
  return [
    {
      seq: 8,
      ts: '2026-12-02T08:00:05.000Z',
      sessionId,
      turnId: null,
      type: 'usage.updated',
      payload: { inputTokens: 200, outputTokens: 80, contextWindow: 128000 },
    },
    {
      seq: 9,
      ts: '2026-12-02T08:00:06.000Z',
      sessionId,
      turnId: null,
      type: 'file.changed',
      payload: { path: 'src/a.ts', kind: 'modified', additions: 12, deletions: 3 },
    },
    {
      seq: 10,
      ts: '2026-12-02T08:00:07.000Z',
      sessionId,
      turnId: null,
      type: 'file.changed',
      payload: { path: 'src/a.ts', kind: 'modified', additions: 1, deletions: 0 },
    },
    {
      seq: 11,
      ts: '2026-12-02T08:00:08.000Z',
      sessionId,
      turnId: null,
      type: 'file.changed',
      payload: { path: 'src/a.ts', kind: 'removed', additions: 0, deletions: 0 },
    },
  ]
}

/** E8: eight frames whose turn `t_1` never reaches a terminal frame. */
export function e8Frames(sessionId = 's_1'): Event[] {
  const deltas: Event[] = []
  for (let seq = 4; seq <= 8; seq++) {
    deltas.push({
      seq,
      ts: tsAt(seq),
      sessionId,
      turnId: 't_1',
      type: 'message.delta',
      payload: { messageId: 'm_1', part: 'text', text: 'x' },
    })
  }
  return [
    {
      seq: 1,
      ts: T0,
      sessionId,
      turnId: null,
      type: 'session.created',
      payload: { sessionId },
    },
    {
      seq: 2,
      ts: tsAt(2),
      sessionId,
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '写测试' } },
    },
    {
      seq: 3,
      ts: tsAt(3),
      sessionId,
      turnId: 't_1',
      type: 'message.started',
      payload: { messageId: 'm_1', part: 'text' },
    },
    ...deltas,
  ]
}

/** E7: a 30-frame log where seq 12 opens turn `t_3` (per the example). */
export function e7Frames(sessionId = 's_1'): Event[] {
  const frames: Event[] = [
    {
      seq: 1,
      ts: T0,
      sessionId,
      turnId: null,
      type: 'session.created',
      payload: { sessionId },
    },
    {
      seq: 2,
      ts: tsAt(2),
      sessionId,
      turnId: 't_1',
      type: 'turn.started',
      payload: { turnId: 't_1', input: { text: '第一回合' } },
    },
    {
      seq: 3,
      ts: tsAt(3),
      sessionId,
      turnId: 't_1',
      type: 'turn.completed',
      payload: { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 1 }, durationMs: 5 },
    },
    {
      seq: 12,
      ts: tsAt(12),
      sessionId,
      turnId: 't_3',
      type: 'turn.started',
      payload: { turnId: 't_3', input: { text: '第三回合' } },
    },
    {
      seq: 13,
      ts: tsAt(13),
      sessionId,
      turnId: 't_3',
      type: 'turn.completed',
      payload: { turnId: 't_3', usage: { inputTokens: 2, outputTokens: 2 }, durationMs: 7 },
    },
  ]
  // Fill seq 4..11 and 14..30 with plain title patches so the log is valid
  // and the prefix 1..11 folds to a clean idle session.
  const rest: number[] = [
    ...Array.from({ length: 8 }, (_, i) => i + 4),
    ...Array.from({ length: 17 }, (_, i) => i + 14),
  ]
  for (const seq of rest) {
    frames.push({
      seq,
      ts: tsAt(seq),
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch: { title: `标题 ${seq}` } },
    })
  }
  return frames.sort((a, b) => a.seq - b.seq)
}
