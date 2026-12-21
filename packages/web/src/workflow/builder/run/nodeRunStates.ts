/*
 * Node run states (card E4): the projection the builder's canvas node cards
 * need out of the live run — one `NodeRunState` per step (a step id equals its
 * node id, S-10). Pending steps have not started, so they produce no entry;
 * output text is the step's JSON, cut at 16 KB; the run-level error rides on
 * every failed step (the protocol folds step failures into the run error).
 * Pure — the shell calls it to build `ctx.runStates`, the Runs panel reuses
 * `stepOutputText` for the collapsible step result.
 */
import type { NodeRunState } from '../contracts.js'
import type { RunLiveState } from '../../run/useRunLive.js'

/** Output text cut-off (16 KB), shared with the panel's step result. */
export const STEP_OUTPUT_LIMIT = 16 * 1024

export interface StepOutputText {
  /** The JSON text of the output; '' when the step has none. */
  text: string
  /** True when the text was longer than the limit and got cut. */
  truncated: boolean
}

/** The step's output as JSON text, truncated at 16 KB. */
export function stepOutputText(output: unknown): StepOutputText {
  if (output === undefined) return { text: '', truncated: false }
  const text = JSON.stringify(output) ?? ''
  if (text.length <= STEP_OUTPUT_LIMIT) return { text, truncated: false }
  return { text: text.slice(0, STEP_OUTPUT_LIMIT), truncated: true }
}

/**
 * Node id → run state of the live run (`ctx.runStates`). A step still
 * `pending` is omitted (the node has not started); the run-level error of a
 * failed run is quoted on each failed step.
 */
export function runStatesOf(live: RunLiveState | null): Map<string, NodeRunState> {
  const states = new Map<string, NodeRunState>()
  if (live === null) return states
  for (const [stepId, step] of Object.entries(live.steps)) {
    if (step.status === 'pending') continue
    const output = stepOutputText(step.output)
    if (step.status === 'failed' && live.error !== null) {
      states.set(stepId, {
        status: step.status,
        ...(output.text !== '' ? { output: output.text } : {}),
        error: `${live.error.code} ${live.error.message}`,
      })
      continue
    }
    states.set(stepId, {
      status: step.status,
      ...(output.text !== '' ? { output: output.text } : {}),
    })
  }
  return states
}
