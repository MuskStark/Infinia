import { describe, expect, it } from 'vitest'
import { EventLog } from '../events/log.js'
import { reduce } from './reducer.js'
import { initialView, type Event } from './view.js'

const TS = '2026-12-01T08:00:00.000Z'
const SID = 's_test'
let seq = 0
const next = (): number => ++seq
const T0 = Date.UTC(2026, 11, 1, 8, 0, 0)
const tsAt = (ms: number): string => new Date(T0 + ms).toISOString()

function sessionCreated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'session.created', payload: { sessionId: 's_other' } }
}
function sessionUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'session.updated', payload: { sessionId: 's_other', patch: { title: 'x' } } }
}
function sessionDeleted(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'session.deleted', payload: { sessionId: 's_other' } }
}
function runUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'run.updated', payload: { runId: 'r_1', status: 'running' } }
}
function runStepUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'run.step.updated', payload: { runId: 'r_1', stepId: 'st_1', status: 'done' } }
}
function notificationCreated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'notification.created', payload: { notificationId: 'n_1', level: 'info', title: 'hello' } }
}
function mcpServerUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: null, type: 'mcp.server.updated', payload: { serverId: 'mcp_1', status: 'connected' } }
}
// The two global frames of card R10 (specs/account, specs/store): no session of their own.
function accountUpdated(): Event {
  return { seq: next(), ts: TS, sessionId: '', turnId: null, type: 'account.updated', payload: { state: 'signed-out', account: null, authorizing: null, lastErrorCode: null } }
}
function storeChanged(): Event {
  return { seq: next(), ts: TS, sessionId: '', turnId: null, type: 'store.changed', payload: { kind: 'installed', packageId: 'app.infinia.a', version: '1.0.0' } }
}
type TurnStartedInput = { text: string; attachments?: Array<string | { id: string; name?: string; mediaType?: string }>; mentions?: string[] }
function turnStarted(turnId: string, input?: TurnStartedInput, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.started', payload: { turnId, ...(input !== undefined ? { input } : {}) } }
}
function turnCompleted(turnId: string, inputTokens: number, outputTokens: number, ts: string = TS, durationMs?: number): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.completed', payload: { turnId, usage: { inputTokens, outputTokens }, ...(durationMs !== undefined ? { durationMs } : {}) } }
}
function turnFailed(turnId: string, code: string, message: string, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.failed', payload: { turnId, error: { code, message } } }
}
function turnCancelled(turnId: string, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId, type: 'turn.cancelled', payload: { turnId } }
}
function turnQueued(turnId: string, position: number, text: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId, type: 'turn.queued', payload: { turnId, position, text } }
}
function messageStarted(messageId: string, part: 'text' | 'reasoning', ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.started', payload: { messageId, part } }
}
function messageDelta(messageId: string, part: 'text' | 'reasoning', text: string, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.delta', payload: { messageId, part, text } }
}
function messageCompleted(messageId: string, part: 'text' | 'reasoning', ts: string = TS, durationMs?: number): Event {
  return {
    seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'message.completed',
    payload: { messageId, part, ...(durationMs !== undefined ? { durationMs } : {}) },
  }
}
function questionAsked(questionId: string, ts: string = TS): Event {
  return {
    seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'question.asked',
    payload: { id: questionId, sessionId: SID, turnId: 't_1', text: 'Which plan?', cardinality: 'single', allowFreeText: true, choices: [{ id: 'c_1', label: 'A' }, { id: 'c_2', label: 'B' }] },
  }
}
function questionAnswered(questionId: string, ts: string = TS): Event {
  return { seq: next(), ts, sessionId: SID, turnId: 't_1', type: 'question.answered', payload: { questionId, answer: { choiceIds: ['c_2'], text: 'B then' } } }
}
function toolCreated(callId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.created', payload: { callId, tool: 'run-command', effect: 'execute', target: 'ls -la', input: { command: 'ls' } } }
}
function toolRunning(callId: string): Event {
  return {
    seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.running',
    payload: { callId, tool: 'run-command', effect: 'execute', target: 'ls -la' },
  }
}
function toolCompleted(callId: string, durationMs = 120): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.completed', payload: { callId, tool: 'run-command', effect: 'execute', target: 'ls -la', durationMs, summary: '3 entries', output: { files: 3 } } }
}
function toolFailed(callId: string, durationMs = 50): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'tool.call.failed', payload: { callId, tool: 'run-command', effect: 'execute', target: 'ls -la', durationMs, error: { code: 'EXEC_TIMEOUT', message: 'timed out' } } }
}
function approvalRequested(approvalId: string, callId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.requested', payload: { approvalId, callId, title: 'Run command', command: 'ls -la', reason: 'execute needs approval', options: ['allow-once', 'allow-always', 'deny'] } }
}
function approvalResolved(approvalId: string): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.resolved', payload: { approvalId, decision: 'allow-once', by: 'user' } }
}
function contextCompacted(droppedMessages = 4): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'context.compacted', payload: { summary: 'earlier turns summarized', droppedMessages } }
}
function usageUpdated(contextWindow: number): Event {
  return { seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'usage.updated', payload: { inputTokens: 900, outputTokens: 100, contextWindow } }
}

describe('reduce', () => {
  describe('events outside the session view', () => {
    const noOps: Event[] = [
      sessionCreated(), sessionUpdated(), sessionDeleted(), runUpdated(),
      runStepUpdated(), notificationCreated(), mcpServerUpdated(),
      accountUpdated(), storeChanged(),
    ]
    it.each(noOps.map((event) => [event.type, event] as const))('%s returns the same view', (_type, event) => {
      expect(reduce(initialView, event)).toBe(initialView)
    })
  })

  describe('turn lifecycle', () => {
    it('turn.started sets running and the current turn', () => {
      const view = reduce(initialView, turnStarted('t_1'))
      expect(view.status).toBe('running')
      expect(view.turnId).toBe('t_1')
    })

    it('turn.completed returns to idle, clears turnId and accumulates usage', () => {
      const one = reduce(reduce(initialView, turnStarted('t_1')), turnCompleted('t_1', 10, 20))
      expect(one.status).toBe('idle')
      expect(one.turnId).toBe(null)
      expect(one.usage).toEqual({ inputTokens: 10, outputTokens: 20, contextWindow: null })
      const two = reduce(reduce(one, turnStarted('t_2')), turnCompleted('t_2', 5, 5))
      expect(two.usage).toEqual({ inputTokens: 15, outputTokens: 25, contextWindow: null })
    })

    it('turn.failed returns to idle and writes lastError', () => {
      const view = reduce(reduce(initialView, turnStarted('t_1')), turnFailed('t_1', 'UPSTREAM_TIMEOUT', 'model timed out'))
      expect(view.status).toBe('idle')
      expect(view.turnId).toBe(null)
      expect(view.lastError).toEqual({ code: 'UPSTREAM_TIMEOUT', message: 'model timed out' })
    })

    it('turn.cancelled folds the session back to idle and clears the turn (S-04 R9/R22)', () => {
      const view = reduce(reduce(initialView, turnStarted('t_1')), turnCancelled('t_1'))
      expect(view.status).toBe('idle')
      expect(view.turnId).toBe(null)
    })
  })

  describe('queue', () => {
    it('keeps queued turns sorted by position', () => {
      let view = reduce(initialView, turnQueued('t_3', 3, 'third'))
      view = reduce(view, turnQueued('t_1', 1, 'first'))
      view = reduce(view, turnQueued('t_2', 2, 'second'))
      expect(view.queue.map((turn) => turn.position)).toEqual([1, 2, 3])
    })

    it('overrides a queued turn with the same turnId', () => {
      let view = reduce(initialView, turnQueued('t_1', 2, 'old'))
      view = reduce(view, turnQueued('t_1', 1, 'new'))
      expect(view.queue).toEqual([{ turnId: 't_1', position: 1, text: 'new' }])
    })

    it('dequeues the matching turn on turn.started', () => {
      let view = reduce(initialView, turnQueued('t_1', 1, 'first'))
      view = reduce(view, turnQueued('t_2', 2, 'second'))
      view = reduce(view, turnStarted('t_1'))
      expect(view.queue.map((turn) => turn.turnId)).toEqual(['t_2'])
    })
  })

  describe('file changes and attachment parsing (S-15 gap fixes, S-04 R8/E15)', () => {
    it('turn.started parses attachment ids/objects and mentions into the user-message entry', () => {
      const view = reduce(initialView, turnStarted('t_1', {
        text: '看图', mentions: ['src/a.ts'],
        attachments: ['at_1', { id: 'at_2', name: '截图.png', mediaType: 'image/png' }],
      }))
      expect(view.timeline[0]).toEqual({
        kind: 'user-message', turnId: 't_1', text: '看图', attachments: ['at_1', 'at_2'],
        attachmentDetails: [{ id: 'at_1' }, { id: 'at_2', name: '截图.png', mediaType: 'image/png' }], mentions: ['src/a.ts'],
      })
    })

    it('input without attachments or mentions keeps the legacy entry shape', () => {
      expect(reduce(initialView, turnStarted('t_1', { text: '纯文本' })).timeline[0])
        .toEqual({ kind: 'user-message', turnId: 't_1', text: '纯文本', attachments: [] })
    })

    it('an old stream without file.changed folds to an empty change list', () => {
      expect(reduce(initialView, messageStarted('m_1', 'text')).fileChanges).toEqual([])
    })
  })

  describe('message parts', () => {
    it('message.started appends an empty open part, ignoring duplicates', () => {
      let view = reduce(initialView, messageStarted('m_1', 'text'))
      expect(view.parts).toEqual([{ messageId: 'm_1', part: 'text', text: '', done: false, startedAt: TS }])
      view = reduce(view, messageStarted('m_1', 'text'))
      expect(view.parts).toHaveLength(1)
    })

    it('message.delta appends text step by step', () => {
      let view = reduce(initialView, messageStarted('m_1', 'text'))
      view = reduce(view, messageDelta('m_1', 'text', 'hel'))
      view = reduce(view, messageDelta('m_1', 'text', 'lo'))
      expect(view.parts[0]).toEqual({ messageId: 'm_1', part: 'text', text: 'hello', done: false, startedAt: TS })
    })

    it('message.delta creates the part when it does not exist yet', () => {
      const view = reduce(initialView, messageDelta('m_1', 'reasoning', 'thinking'))
      expect(view.parts[0]).toEqual({ messageId: 'm_1', part: 'reasoning', text: 'thinking', done: false, startedAt: TS })
    })

    it('message.completed closes the part by messageId and part', () => {
      let view = reduce(initialView, messageStarted('m_1', 'text'))
      view = reduce(view, messageStarted('m_1', 'reasoning'))
      view = reduce(view, messageDelta('m_1', 'text', 'body'))
      view = reduce(view, messageCompleted('m_1', 'text'))
      expect(view.parts.find((p) => p.part === 'text')?.done).toBe(true)
      expect(view.parts.find((p) => p.part === 'reasoning')?.done).toBe(false)
    })

    it('message.completed for an unknown part leaves the view alone', () => {
      const view = reduce(initialView, messageCompleted('m_missing', 'text'))
      expect(view).toBe(initialView)
    })
  })

  describe('tool activity', () => {
    it('created → running → completed moves one row through its states', () => {
      const created = reduce(initialView, toolCreated('call_1'))
      expect(created.activity).toEqual([
        { callId: 'call_1', tool: 'run-command', effect: 'execute', target: 'ls -la', input: { command: 'ls' }, status: 'created' },
      ])
      const running = reduce(created, toolRunning('call_1'))
      expect(running.activity[0]?.status).toBe('running')
      const completed = reduce(running, toolCompleted('call_1'))
      expect(completed.activity).toEqual([
        { callId: 'call_1', tool: 'run-command', effect: 'execute', target: 'ls -la', input: { command: 'ls' }, status: 'completed', durationMs: 120, summary: '3 entries', output: { files: 3 } },
      ])
    })

    it('tool.call.failed records duration and error', () => {
      const view = reduce(reduce(initialView, toolCreated('call_1')), toolFailed('call_1'))
      expect(view.activity[0]).toMatchObject({ callId: 'call_1', status: 'failed', durationMs: 50, error: { code: 'EXEC_TIMEOUT', message: 'timed out' } })
    })

    it('ignores a duplicate tool.call.created for the same callId', () => {
      let view = reduce(initialView, toolCreated('call_1'))
      view = reduce(view, toolCreated('call_1'))
      expect(view.activity).toHaveLength(1)
    })

    it('ignores running/completed for an unknown callId', () => {
      expect(reduce(initialView, toolRunning('call_x'))).toBe(initialView)
      expect(reduce(initialView, toolCompleted('call_x'))).toBe(initialView)
    })

    it('keeps one row per callId in arrival order', () => {
      let view = reduce(initialView, toolCreated('call_1'))
      view = reduce(view, toolCreated('call_2'))
      expect(view.activity.map((step) => step.callId)).toEqual(['call_1', 'call_2'])
    })
  })

  describe('approvals', () => {
    it('approval.requested stores the request and sets awaiting-approval', () => {
      const view = reduce(initialView, approvalRequested('ap_1', 'call_1'))
      expect(view.status).toBe('awaiting-approval')
      expect(view.approvals).toEqual([
        { approvalId: 'ap_1', callId: 'call_1', title: 'Run command', command: 'ls -la', reason: 'execute needs approval', options: ['allow-once', 'allow-always', 'deny'] },
      ])
    })

    it('overrides a request with the same approvalId', () => {
      const view = reduce(initialView, {
        seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'approval.requested',
        payload: { approvalId: 'ap_1', callId: 'call_1', title: 'Other', reason: 'again', options: ['deny'] },
      })
      expect(view.approvals).toHaveLength(1)
      expect(view.approvals[0]?.title).toBe('Other')
    })

    it('approval.resolved records the resolution and returns to running once nothing is pending', () => {
      let view = reduce(initialView, approvalRequested('ap_1', 'call_1'))
      view = reduce(view, approvalResolved('ap_1'))
      expect(view.approvals[0]?.resolution).toEqual({ decision: 'allow-once', by: 'user' })
      expect(view.status).toBe('running')
    })

    it('stays awaiting-approval while another approval is unresolved', () => {
      let view = reduce(initialView, approvalRequested('ap_1', 'call_1'))
      view = reduce(view, approvalRequested('ap_2', 'call_2'))
      view = reduce(view, approvalResolved('ap_1'))
      expect(view.status).toBe('awaiting-approval')
      view = reduce(view, approvalResolved('ap_2'))
      expect(view.status).toBe('running')
    })
  })

  describe('context and usage', () => {
    it('context.compacted records the last compaction', () => {
      const view = reduce(initialView, contextCompacted(4))
      expect(view.lastCompaction).toEqual({ summary: 'earlier turns summarized', droppedMessages: 4 })
    })

    it('usage.updated overwrites usage including contextWindow', () => {
      const seeded = { ...initialView, usage: { inputTokens: 1, outputTokens: 2, contextWindow: null } }
      const view = reduce(seeded, usageUpdated(8192))
      expect(view.usage).toEqual({ inputTokens: 900, outputTokens: 100, contextWindow: 8192 })
    })
  })

  describe('timeline', () => {
    it('records entries in event arrival order across kinds', () => {
      let view = reduce(initialView, turnStarted('t_1', { text: 'ship it', attachments: ['a.txt'] }))
      view = reduce(view, messageStarted('m_1', 'text'))
      view = reduce(view, toolCreated('call_1'))
      view = reduce(view, approvalRequested('ap_1', 'call_1'))
      view = reduce(view, questionAsked('q_1'))
      expect(view.timeline).toEqual([
        { kind: 'user-message', turnId: 't_1', text: 'ship it', attachments: ['a.txt'], attachmentDetails: [{ id: 'a.txt' }] },
        { kind: 'message', messageId: 'm_1', partIds: ['m_1:text'] },
        { kind: 'activity', callId: 'call_1' },
        { kind: 'approval', approvalId: 'ap_1' },
        { kind: 'question', questionId: 'q_1' },
      ])
    })

    it('groups multiple parts of one message into a single entry', () => {
      let view = reduce(initialView, messageStarted('m_1', 'reasoning'))
      view = reduce(view, messageStarted('m_1', 'text'))
      expect(view.timeline.filter((entry) => entry.kind === 'message')).toEqual([
        { kind: 'message', messageId: 'm_1', partIds: ['m_1:reasoning', 'm_1:text'] },
      ])
    })

    it('turn.started without input adds no user-message entry', () => {
      const view = reduce(initialView, turnStarted('t_1'))
      expect(view.timeline).toEqual([])
    })

    it('repeated events never duplicate timeline entries', () => {
      let view = reduce(initialView, toolCreated('call_1'))
      view = reduce(view, toolCreated('call_1'))
      view = reduce(view, approvalRequested('ap_1', 'call_1'))
      view = reduce(view, approvalRequested('ap_1', 'call_1'))
      expect(view.timeline).toEqual([
        { kind: 'activity', callId: 'call_1' },
        { kind: 'approval', approvalId: 'ap_1' },
      ])
    })
  })

  describe('durations', () => {
    const T1 = '2026-12-01T08:00:01.000Z'
    const T3 = '2026-12-01T08:00:03.000Z'

    it('part durationMs comes from the message.completed payload when present', () => {
      let view = reduce(initialView, messageStarted('m_1', 'text', T1))
      view = reduce(view, messageCompleted('m_1', 'text', T3, 42))
      expect(view.parts[0]).toMatchObject({ startedAt: T1, endedAt: T3, durationMs: 42 })
    })

    it('part durationMs falls back to the frame ts delta', () => {
      let view = reduce(initialView, messageStarted('m_1', 'text', T1))
      view = reduce(view, messageCompleted('m_1', 'text', T3))
      expect(view.parts[0]).toMatchObject({ startedAt: T1, endedAt: T3, durationMs: 2000 })
    })

    it('an open part carries startedAt but no durationMs', () => {
      const view = reduce(initialView, messageStarted('m_1', 'text', T1))
      expect(view.parts[0]).toMatchObject({ startedAt: T1, done: false })
      expect(view.parts[0]?.durationMs).toBeUndefined()
    })

    it('turn.completed records the payload durationMs when present', () => {
      let view = reduce(initialView, turnStarted('t_1', undefined, T1))
      view = reduce(view, turnCompleted('t_1', 1, 2, T3, 1500))
      expect(view.turnDurations).toEqual({ t_1: 1500 })
    })

    it('turn.completed derives durationMs from the frame ts when absent', () => {
      let view = reduce(initialView, turnStarted('t_1', undefined, T1))
      view = reduce(view, turnCompleted('t_1', 1, 2, T3))
      expect(view.turnDurations).toEqual({ t_1: 2000 })
    })

    it('turn.failed and turn.cancelled derive durationMs from the frame ts', () => {
      let view = reduce(initialView, turnStarted('t_1', undefined, T1))
      view = reduce(view, turnFailed('t_1', 'UPSTREAM_X', 'boom', T3))
      expect(view.turnDurations).toEqual({ t_1: 2000 })
      const cancelled = reduce(reduce(initialView, turnStarted('t_2', undefined, T1)), turnCancelled('t_2', T3))
      expect(cancelled.turnDurations).toEqual({ t_2: 2000 })
    })
  })

  describe('questions', () => {
    it('an answer for an unknown question leaves the view alone', () => {
      expect(reduce(initialView, questionAnswered('q_missing'))).toBe(initialView)
    })

    it('carries the batch group fields (header/groupId/index/total) into the view (S-15 R42)', () => {
      const event: Event = {
        seq: next(), ts: TS, sessionId: SID, turnId: 't_1', type: 'question.asked',
        payload: {
          id: 'q_1', sessionId: SID, turnId: 't_1', text: '用哪种数据库?',
          cardinality: 'single', allowFreeText: false,
          choices: [{ id: 'SQLite', label: 'SQLite' }, { id: 'PostgreSQL', label: 'PostgreSQL' }],
          header: '数据库', groupId: 'c_1', index: 1, total: 2,
        },
      }
      const view = reduce(initialView, event)
      expect(view.questions.q_1).toMatchObject({ header: '数据库', groupId: 'c_1', index: 1, total: 2 })
    })

    it('a group-less question leaves the additive fields undefined', () => {
      const view = reduce(initialView, questionAsked('q_1'))
      expect(view.questions.q_1).toMatchObject({ questionId: 'q_1' })
      expect(view.questions.q_1?.groupId).toBeUndefined()
      expect(view.questions.q_1?.header).toBeUndefined()
    })
    // Card V-F's choice-description fold lives in reducer.questionDescriptions.test.ts
    // (moved to keep this file under the 500-line rule).
  })

  describe('replay', () => {
    it('out-of-order arrival folds to the same view as seq order (old events first)', () => {
      // Array elements evaluate in order, so seq stays monotonic.
      const ordered: Event[] = [
        turnStarted('t_1', { text: 'build it' }, tsAt(250)),
        messageStarted('m_1', 'reasoning', tsAt(500)),
        messageDelta('m_1', 'reasoning', 'hmm', tsAt(750)),
        messageStarted('m_1', 'text', tsAt(1000)),
        messageDelta('m_1', 'text', 'here', tsAt(1250)),
        toolCreated('call_1'),
        toolRunning('call_1'),
        toolCompleted('call_1'),
        approvalRequested('ap_1', 'call_1'),
        approvalResolved('ap_1'),
        questionAsked('q_1', tsAt(1500)),
        questionAnswered('q_1', tsAt(1750)),
        messageCompleted('m_1', 'text', tsAt(2000)),
        turnCompleted('t_1', 10, 20, tsAt(4000)),
      ]
      const inOrder = ordered.reduce(reduce, initialView)
      const log = new EventLog()
      for (const event of [...ordered].reverse()) log.push(event)
      expect(log.all().map((event) => event.seq)).toEqual(ordered.map((event) => event.seq))
      const replayed = log.all().reduce(reduce, initialView)
      expect(JSON.stringify(replayed)).toBe(JSON.stringify(inOrder))
      expect(inOrder.turnDurations['t_1']).toBe(3750)
      expect(inOrder.questions['q_1']?.answer).toEqual({ choiceIds: ['c_2'], text: 'B then' })
      expect(inOrder.pendingQuestion).toBe(null)
      expect(inOrder.timeline.map((entry) => entry.kind)).toEqual([
        'user-message', 'message', 'activity', 'approval', 'question',
      ])
    })

    it('an old stream without the new payload fields projects no user-message and no questions', () => {
      let view = reduce(initialView, turnStarted('t_1'))
      view = reduce(view, messageStarted('m_1', 'text'))
      view = reduce(view, toolCreated('call_1'))
      view = reduce(view, approvalRequested('ap_1', 'call_1'))
      expect(view.timeline.map((entry) => entry.kind)).toEqual(['message', 'activity', 'approval'])
      expect(view.questions).toEqual({})
      expect(view.pendingQuestion).toBe(null)
      expect(view.turnDurations).toEqual({})
    })
  })

  describe('immutability', () => {
    it('never mutates the input view', () => {
      let built = initialView
      built = reduce(built, toolCreated('call_1'))
      built = reduce(built, messageDelta('m_1', 'text', 'hi'))
      built = reduce(built, turnQueued('t_2', 1, 'later'))
      built = reduce(built, approvalRequested('ap_1', 'call_1'))
      const snapshot = JSON.stringify(built)
      reduce(built, messageDelta('m_1', 'text', ' more'))
      reduce(built, turnCompleted('t_1', 3, 4))
      reduce(built, approvalResolved('ap_1'))
      reduce(built, turnStarted('t_2'))
      expect(JSON.stringify(built)).toBe(snapshot)
    })

    it('shares structure for untouched branches', () => {
      const withApproval = reduce(initialView, approvalRequested('ap_1', 'call_1'))
      const withMessage = reduce(withApproval, messageDelta('m_1', 'text', 'hi'))
      expect(withMessage.approvals).toBe(withApproval.approvals)
      expect(withMessage.parts).not.toBe(withApproval.parts)
    })
  })
})
