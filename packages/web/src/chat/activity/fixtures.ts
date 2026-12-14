/*
 * Shared fixtures for the activity tests (cards F2.6/F2.7): `tool.call.*`
 * and `approval.*` events in the exact protocol wire shape, folded with the
 * client reducer so the test inputs carry the real SessionView activity and
 * approval shapes — the same fold the shell performs.
 */
import { initialView, reduce, type Effect, type Event, type SessionView } from '@infinia/v2-client'

import type { ActivityCall } from './types.js'

const TS = '2026-12-01T08:00:00.000Z'
const SESSION = 's_activity'
const TURN = 't_1'
let seq = 0

function nextSeq(): number {
  seq += 1
  return seq
}

export interface ToolCallFields {
  readonly callId: string
  readonly tool: string
  readonly effect: Effect
  readonly target: string
  readonly input?: unknown
}

export function toolCreated(fields: ToolCallFields): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'tool.call.created',
    payload: {
      callId: fields.callId,
      tool: fields.tool,
      effect: fields.effect,
      target: fields.target,
      ...(fields.input !== undefined ? { input: fields.input } : {}),
    },
  }
}

export function toolRunning(fields: ToolCallFields): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'tool.call.running',
    payload: {
      callId: fields.callId,
      tool: fields.tool,
      effect: fields.effect,
      target: fields.target,
      ...(fields.input !== undefined ? { input: fields.input } : {}),
    },
  }
}

export function toolCompleted(
  fields: ToolCallFields & {
    readonly durationMs: number
    readonly summary: string
    readonly output?: unknown
  },
): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'tool.call.completed',
    payload: {
      callId: fields.callId,
      tool: fields.tool,
      effect: fields.effect,
      target: fields.target,
      durationMs: fields.durationMs,
      summary: fields.summary,
      ...(fields.input !== undefined ? { input: fields.input } : {}),
      ...(fields.output !== undefined ? { output: fields.output } : {}),
    },
  }
}

export function toolFailed(
  fields: ToolCallFields & {
    readonly durationMs: number
    readonly code: string
    readonly message: string
  },
): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'tool.call.failed',
    payload: {
      callId: fields.callId,
      tool: fields.tool,
      effect: fields.effect,
      target: fields.target,
      durationMs: fields.durationMs,
      error: { code: fields.code, message: fields.message },
    },
  }
}

export function approvalRequested(fields: {
  readonly approvalId: string
  readonly callId: string
  readonly title: string
  readonly reason: string
  readonly command?: string
}): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'approval.requested',
    payload: {
      approvalId: fields.approvalId,
      callId: fields.callId,
      title: fields.title,
      reason: fields.reason,
      options: ['allow-once', 'allow-always', 'deny'],
      ...(fields.command !== undefined ? { command: fields.command } : {}),
    },
  }
}

export function approvalResolved(fields: {
  readonly approvalId: string
  readonly decision: 'allow-once' | 'allow-always' | 'deny'
  readonly by: 'user' | 'timeout' | 'cancel' | 'hook'
}): Event {
  return {
    seq: nextSeq(),
    ts: TS,
    sessionId: SESSION,
    turnId: TURN,
    type: 'approval.resolved',
    payload: {
      approvalId: fields.approvalId,
      decision: fields.decision,
      by: fields.by,
    },
  }
}

/** Folds events in order, exactly as the shell does. */
export function fold(...events: Event[]): SessionView {
  let view: SessionView = initialView
  for (const event of events) view = reduce(view, event)
  return view
}

/** The ledger row for a callId: its step plus its approval, when one exists. */
export function callAt(view: SessionView, callId: string): ActivityCall {
  const step = view.activity.find((candidate) => candidate.callId === callId)
  if (step === undefined) throw new Error(`no activity step for ${callId}`)
  const approval = view.approvals.find((candidate) => candidate.callId === callId)
  return approval === undefined ? { step } : { step, approval }
}
