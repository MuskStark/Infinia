import { describe, expect, it } from 'vitest'
import type { Session } from '@infinia/v2-protocol'
import { reduce } from './reducer.js'
import {
  selectActivityForTurn,
  selectContextRatio,
  selectIsEmptySessionResource,
  selectIsBusy,
  selectNewestEmptySession,
  selectPendingApprovals,
  selectTurnDuration,
  selectUserMessages,
} from './selectors.js'
import { initialView, type SessionView } from './view.js'

// A schema-valid Session list resource (specs/web R27 fixtures).
function makeListSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 's_empty_1',
    title: '',
    model: null,
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
    // specs/projects R3 (card P1): legacy list fixtures carry no project.
    projectId: null,
    ...overrides,
  }
}

const withStatus = (status: SessionView['status']): SessionView => ({ ...initialView, status })
const T1 = '2026-12-01T08:00:01.000Z'
const T3 = '2026-12-01T08:00:03.000Z'

describe('selectors', () => {
  it('selectPendingApprovals returns only approvals without a resolution', () => {
    const withOne = reduce(initialView, {
      seq: 1, ts: '2026-12-01T08:00:00.000Z', sessionId: 's_test', turnId: 't_1',
      type: 'approval.requested',
      payload: { approvalId: 'ap_1', callId: 'call_1', title: 'Run command', reason: 'needs approval', options: ['allow-once', 'deny'] },
    })
    const resolved = reduce(withOne, {
      seq: 2, ts: '2026-12-01T08:00:01.000Z', sessionId: 's_test', turnId: 't_1',
      type: 'approval.resolved', payload: { approvalId: 'ap_1', decision: 'deny', by: 'timeout' },
    })
    expect(selectPendingApprovals(withOne)).toHaveLength(1)
    expect(selectPendingApprovals(resolved)).toEqual([])
    expect(selectPendingApprovals(initialView)).toEqual([])
  })

  it('selectContextRatio returns null when the context window is unknown', () => {
    expect(selectContextRatio(initialView)).toBe(null)
    expect(selectContextRatio({ ...initialView, usage: { inputTokens: 1, outputTokens: 1, contextWindow: 0 } })).toBe(null)
  })

  it('selectContextRatio divides used tokens by the context window', () => {
    const view: SessionView = { ...initialView, usage: { inputTokens: 600, outputTokens: 400, contextWindow: 8000 } }
    expect(selectContextRatio(view)).toBe(0.125)
  })

  it('selectIsBusy is true for running and awaiting-approval only', () => {
    expect(selectIsBusy(withStatus('idle'))).toBe(false)
    expect(selectIsBusy(withStatus('cancelled'))).toBe(false)
    expect(selectIsBusy(withStatus('running'))).toBe(true)
    expect(selectIsBusy(withStatus('awaiting-approval'))).toBe(true)
  })

  it('selectActivityForTurn returns all steps when no turnId is given', () => {
    const started = reduce(initialView, {
      seq: 1, ts: '2026-12-01T08:00:00.000Z', sessionId: 's_test', turnId: 't_1',
      type: 'turn.started', payload: { turnId: 't_1' },
    })
    const view = reduce(started, {
      seq: 2, ts: '2026-12-01T08:00:00.000Z', sessionId: 's_test', turnId: 't_1',
      type: 'tool.call.created',
      payload: { callId: 'call_1', tool: 'read-file', effect: 'read', target: 'a.ts' },
    })
    expect(selectActivityForTurn(view)).toEqual(view.activity)
    expect(selectActivityForTurn(view, 't_1')).toEqual(view.activity)
  })

  it('selectActivityForTurn returns nothing for another turn', () => {
    const view: SessionView = { ...initialView, turnId: 't_1' }
    expect(selectActivityForTurn(view, 't_2')).toEqual([])
    expect(selectActivityForTurn({ ...initialView, turnId: null }, 't_1')).toEqual([])
  })

  it('selectUserMessages returns the timeline user inputs in arrival order', () => {
    let view = reduce(initialView, {
      seq: 1, ts: T1, sessionId: 's_test', turnId: 't_1',
      type: 'turn.started', payload: { turnId: 't_1', input: { text: 'first' } },
    })
    view = reduce(view, {
      seq: 2, ts: T3, sessionId: 's_test', turnId: 't_2',
      type: 'turn.started', payload: { turnId: 't_2', input: { text: 'second', attachments: ['a.txt'] } },
    })
    expect(selectUserMessages(view)).toEqual([
      { kind: 'user-message', turnId: 't_1', text: 'first', attachments: [] },
      { kind: 'user-message', turnId: 't_2', text: 'second', attachments: ['a.txt'], attachmentDetails: [{ id: 'a.txt' }] },
    ])
    expect(selectUserMessages(initialView)).toEqual([])
  })

  it('selectTurnDuration returns the recorded duration and null while running or unknown', () => {
    let view = reduce(initialView, {
      seq: 1, ts: T1, sessionId: 's_test', turnId: 't_1',
      type: 'turn.started', payload: { turnId: 't_1' },
    })
    expect(selectTurnDuration(view, 't_1')).toBe(null)
    view = reduce(view, {
      seq: 2, ts: T3, sessionId: 's_test', turnId: 't_1',
      type: 'turn.completed', payload: { turnId: 't_1', usage: { inputTokens: 1, outputTokens: 1 }, durationMs: 900 },
    })
    expect(selectTurnDuration(view, 't_1')).toBe(900)
    expect(selectTurnDuration(view, 't_missing')).toBe(null)
  })

  // specs/web R27: the new-session action reuses an empty session derived
  // from the list resource (no turn signal on Session — untitled, idle and
  // never active after creation).
  it('selectIsEmptySessionResource is true only for untitled idle sessions without activity', () => {
    expect(selectIsEmptySessionResource(makeListSession())).toBe(true)
    // A turn bumped updatedAt (any frame after creation does).
    expect(selectIsEmptySessionResource(makeListSession({ updatedAt: '2026-12-01T08:00:05Z' }))).toBe(false)
    // A live turn is never a reuse target.
    expect(selectIsEmptySessionResource(makeListSession({ status: 'running' }))).toBe(false)
    expect(selectIsEmptySessionResource(makeListSession({ status: 'awaiting-approval' }))).toBe(false)
    // Titled (used or renamed) sessions are not empty.
    expect(selectIsEmptySessionResource(makeListSession({ title: '修复登录页' }))).toBe(false)
  })

  it('selectNewestEmptySession picks the latest-touched empty one and skips the rest', () => {
    const older = makeListSession({ id: 's_empty_1', createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T08:00:00Z' })
    const used = makeListSession({ id: 's_used', title: '有历史', updatedAt: '2026-12-01T09:00:00Z' })
    const newest = makeListSession({ id: 's_empty_2', createdAt: '2026-12-01T08:30:00Z', updatedAt: '2026-12-01T08:30:00Z' })
    // List order is server order (pinned first, updatedAt desc): the used
    // session sorts first here, so "first empty in order" would be wrong.
    expect(selectNewestEmptySession([used, newest, older])).toBe(newest)
    expect(selectNewestEmptySession([used])).toBe(undefined)
    expect(selectNewestEmptySession([])).toBe(undefined)
  })
})
