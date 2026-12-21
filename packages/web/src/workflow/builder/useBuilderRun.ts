/*
 * The builder's live test run (card E2): one run watched at a time over the
 * run-scoped SSE subscription (`useRunStream`, folded by the run panel's
 * `applyRunEvent`). The shell starts watching when the run dialog accepts a
 * run (`start`), or when the Runs panel picks a history entry (`watch` — its
 * snapshot seeds the fold). The run-scoped stream carries no replay: a run
 * that finishes before the subscription opens (a workflow whose first step
 * fails at once) would stay "running" forever, so the run resource is read
 * once after the subscription opens and merged into the fold. Exposes the
 * per-node run states the node cards' status badges read.
 */
import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Run } from '@infinia/v2-protocol'

import { applyRunEvent, runLiveFromSnapshot, type RunLiveState } from '../run/useRunLive.js'
import { useRunStream, type RunStreamConnect } from '../run/runStream.js'
import { workflowRunsKey } from '../list/useWorkflowList.js'
import { isRunActive } from '../list/runStatus.js'
import type { NodeRunState } from './contracts.js'

/** Output text cap of one node's run state (contracts.ts). */
const OUTPUT_LIMIT = 16 * 1024

export interface BuilderRun {
  /** The watched run id, null before the first run of this session. */
  liveRunId: string | null
  /** The live fold of the watched run; null before `start`/`watch`. */
  live: RunLiveState | null
  /** Starts watching a fresh run (the dialog's `onStarted`). */
  start(runId: string): void
  /** Switches to a run and seeds the fold from its snapshot. */
  watch(run: Run): void
}

type RunReader = { getRun(id: string): Promise<Run> }

/**
 * Merges a run resource into the fold, monotonically: a step or the run
 * itself moves only from an active state to the snapshot's terminal one, so
 * a snapshot read before a live event can never undo it.
 */
export function mergeRunSnapshot(state: RunLiveState, run: Run): RunLiveState {
  let steps = state.steps
  for (const step of run.steps) {
    const prev = steps[step.stepId]
    if (prev !== undefined && prev.status !== 'pending' && prev.status !== 'running') continue
    steps = {
      ...steps,
      [step.stepId]: { status: step.status, output: step.output, startedAtMs: prev?.startedAtMs ?? null, durationMs: prev?.durationMs ?? null },
    }
  }
  const runFinished = isRunActive(state.status) && !isRunActive(run.status)
  if (steps === state.steps && !runFinished) return state
  return { ...state, steps, ...(runFinished ? { status: run.status, error: run.error ?? null, currentStep: null } : {}) }
}

export function useBuilderRun(
  connect: RunStreamConnect | undefined,
  reader: RunReader | null,
  workflowId: string | null,
): BuilderRun {
  const queryClient = useQueryClient()
  const [liveRunId, setLiveRunId] = useState<string | null>(null)
  const [live, setLive] = useState<RunLiveState | null>(null)
  const liveStatus = live?.status ?? null

  useRunStream(liveRunId, connect, (event) => {
    setLive((prev) => (prev === null || liveRunId === null ? prev : applyRunEvent(prev, liveRunId, event)))
  })

  useEffect(() => {
    if (liveRunId === null || reader === null) return
    const controller = new AbortController()
    void reader
      .getRun(liveRunId)
      .then((run) => {
        if (controller.signal.aborted) return
        setLive((prev) => (prev === null ? runLiveFromSnapshot(run, Date.now()) : mergeRunSnapshot(prev, run)))
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [liveRunId, reader])

  // The history's row of the watched run was listed from the 202 / a stale
  // page: refetch the list once the run reached a terminal state.
  useEffect(() => {
    if (liveRunId === null || liveStatus === null || workflowId === null || isRunActive(liveStatus)) return
    void queryClient.invalidateQueries({ queryKey: workflowRunsKey(workflowId) })
  }, [liveRunId, liveStatus, workflowId, queryClient])

  return useMemo<BuilderRun>(
    () => ({
      liveRunId,
      live,
      start: (runId) => {
        setLive({
          status: 'running',
          currentStep: null,
          steps: {},
          error: null,
          approvals: [],
        })
        setLiveRunId(runId)
      },
      watch: (run) => {
        setLive(runLiveFromSnapshot(run, Date.now()))
        setLiveRunId(run.id)
      },
    }),
    [live, liveRunId],
  )
}

/** Node id → run state for the node cards' status badges (contracts.ts). */
export function runStatesOf(live: RunLiveState | null): ReadonlyMap<string, NodeRunState> {
  const map = new Map<string, NodeRunState>()
  if (live === null) return map
  for (const [stepId, step] of Object.entries(live.steps)) {
    // A still-pending step shows no badge (the four badge states only).
    if (step.status === 'pending') continue
    map.set(stepId, {
      status: step.status,
      ...(step.output !== undefined ? { output: outputTextOf(step.output) } : {}),
    })
  }
  return map
}

/** A step's output as truncated JSON text (the inspector shows the same). */
function outputTextOf(output: unknown): string {
  let text: string
  try {
    text = JSON.stringify(output) ?? ''
  } catch {
    text = String(output)
  }
  return text.length > OUTPUT_LIMIT ? text.slice(0, OUTPUT_LIMIT) : text
}
