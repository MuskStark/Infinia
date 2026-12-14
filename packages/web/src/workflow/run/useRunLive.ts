// Live run state (card F3.2): the client-side fold of the S-10 run frames
// over a run snapshot. The page pulls `GET /runs/:id` (or the history entry)
// first, then applies `run.updated` / `run.step.updated` / `approval.*`
// increments from the run stream. Step durations are measured from the
// frames' own timestamps (`pending→running` records the start, the terminal
// frame freezes the total) so a full log replay converges to the same state
// as the live frames — the snapshot fold stays idempotent under reconnects.
//
// The protocol carries no per-step timing, so a step that was already
// terminal in the snapshot shows no measured duration (the run total from
// startedAt/finishedAt is the fallback the history rows use).
import { useEffect, useState } from 'react'
import type { ApprovalCardData, ApprovalResolution } from '../../chat/cards/ApprovalCard.js'
import type { Event } from '@infinia/v2-protocol'
import { RunStepStatuses, type Run, type RunStatus, type RunStepStatus } from '@infinia/v2-protocol'

import { parseRunStatus } from '../list/runStatus.js'

/** One step card's live data. */
export interface RunLiveStep {
  status: RunStepStatus
  /** Last `completed` output payload (S-10: only completed carries one). */
  output: unknown
  /** Frame timestamp of the pending→running transition, when observed. */
  startedAtMs: number | null
  /** Frozen duration once the step reached a terminal state. */
  durationMs: number | null
}

export interface RunLiveState {
  status: RunStatus
  /** The step id from `run.updated.currentStep`, null on terminal frames. */
  currentStep: string | null
  steps: Record<string, RunLiveStep>
  /** Run-level error (from the snapshot; frames do not carry one). */
  error: { code: string; message: string } | null
  approvals: ApprovalCardData[]
}

function parseStepStatus(value: string): RunStepStatus | null {
  return (RunStepStatuses as readonly string[]).includes(value) ? (value as RunStepStatus) : null
}

/** Folds a run resource into the initial live state (E7 precondition). */
export function runLiveFromSnapshot(run: Run, nowMs: number): RunLiveState {
  const steps: Record<string, RunLiveStep> = {}
  for (const step of run.steps) {
    steps[step.stepId] = {
      status: step.status,
      output: step.output,
      // No frame timestamps for snapshot-only steps: already-terminal steps
      // keep duration null, an in-flight step starts measuring from now.
      startedAtMs: step.status === 'running' ? nowMs : null,
      durationMs: null,
    }
  }
  const currentStep = run.steps.find((step) => step.status === 'running')?.stepId ?? null
  return {
    status: run.status,
    currentStep,
    steps,
    error: run.error ?? null,
    approvals: [],
  }
}

/**
 * Applies one stream event to the live state. Events belonging to another
 * session id (the run id is the log key, S-10) are ignored so a shared or
 * replayed transport cannot corrupt the panel. Pure: returns a new state or
 * the same one when the event is a no-op.
 */
export function applyRunEvent(state: RunLiveState, runId: string, event: Event): RunLiveState {
  if (event.sessionId !== runId) return state
  switch (event.type) {
    case 'run.updated': {
      const payload = event.payload
      if (payload.runId !== runId) return state
      const status = parseRunStatus(payload.status)
      if (status === null) return state
      return { ...state, status, currentStep: payload.currentStep ?? null }
    }
    case 'run.step.updated': {
      const payload = event.payload
      if (payload.runId !== runId) return state
      const status = parseStepStatus(payload.status)
      if (status === null) return state
      const prev = state.steps[payload.stepId]
      const ts = Date.parse(event.ts)
      let startedAtMs = prev?.startedAtMs ?? null
      let durationMs = prev?.durationMs ?? null
      if (prev !== undefined && prev.status === 'pending' && status === 'running') {
        startedAtMs = Number.isNaN(ts) ? Date.now() : ts
      }
      if (prev !== undefined && prev.status === 'running' && status !== 'running') {
        durationMs = startedAtMs !== null && !Number.isNaN(ts) ? Math.max(0, ts - startedAtMs) : null
      }
      const output = status === 'completed' && payload.output !== undefined ? payload.output : prev?.output
      const next: RunLiveStep = { status, output, startedAtMs, durationMs }
      return { ...state, steps: { ...state.steps, [payload.stepId]: next } }
    }
    case 'approval.requested': {
      const payload = event.payload
      if (state.approvals.some((approval) => approval.approvalId === payload.approvalId)) return state
      const request: ApprovalCardData = {
        approvalId: payload.approvalId,
        title: payload.title,
        reason: payload.reason,
        options: payload.options,
        ...(payload.command !== undefined ? { command: payload.command } : {}),
      }
      return { ...state, approvals: [...state.approvals, request] }
    }
    case 'approval.resolved': {
      const payload = event.payload
      const known = state.approvals.some((approval) => approval.approvalId === payload.approvalId)
      const resolution: ApprovalResolution = { decision: payload.decision, by: payload.by }
      const approvals = known
        ? state.approvals.map((approval) =>
            approval.approvalId === payload.approvalId ? { ...approval, resolution } : approval,
          )
        : state.approvals
      return { ...state, approvals }
    }
    default:
      return state
  }
}

/** Per-second wall clock for the live durations; idle (1 Hz only when active). */
export function useElapsedTick(active: boolean): number {
  const [now, setNow] = useState<number>(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 1000)
    return () => {
      clearInterval(timer)
    }
  }, [active])
  return now
}
