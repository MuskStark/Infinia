/// <reference types="node" />

import type {
  SubagentOutcome,
  SubagentPort,
  SubagentRequest,
  SubagentRun,
  SubagentWaitOptions,
} from '../subagent.js'

type ToolError = Extract<SubagentOutcome, { kind: 'failed' }>['error']

interface RunState {
  request: SubagentRequest
  outcome: SubagentOutcome | null
  waiters: Array<(outcome: SubagentOutcome) => void>
}

/**
 * Drivable `SubagentPort`: `start` records the request and returns a run the
 * test settles programmatically via `complete`/`fail`, or the run itself
 * settles via `cancel`. Waiting on an aborted signal resolves that waiter
 * with `{kind:'cancelled'}` without settling the run. Runs never started by
 * the port are unknown to `complete`/`fail`.
 */
export class FakeSubagentPort implements SubagentPort {
  readonly starts: SubagentRequest[] = []

  private nextId = 1
  private readonly runs = new Map<string, RunState>()

  start(request: SubagentRequest): SubagentRun {
    this.starts.push(request)
    const id = `sa_${this.nextId}`
    this.nextId += 1
    const state: RunState = { request, outcome: null, waiters: [] }
    this.runs.set(id, state)
    return {
      id,
      wait: (options?: SubagentWaitOptions): Promise<SubagentOutcome> =>
        this.wait(state, options),
      cancel: async (): Promise<void> => {
        this.settle(state, { kind: 'cancelled' })
      },
    }
  }

  /** Settle a run as completed with the given summary. */
  complete(id: string, summary: string): void {
    this.settleById(id, { kind: 'completed', summary })
  }

  /** Settle a run as failed with a structured error. */
  fail(id: string, error: ToolError): void {
    this.settleById(id, { kind: 'failed', error })
  }

  /** Immediate outcome of a run, or `null` while still pending. */
  outcomeOf(id: string): SubagentOutcome | null {
    return this.runs.get(id)?.outcome ?? null
  }

  private async wait(
    state: RunState,
    options?: SubagentWaitOptions,
  ): Promise<SubagentOutcome> {
    const immediate = state.outcome
    if (immediate !== null) return immediate
    return new Promise<SubagentOutcome>((resolve) => {
      const finish = (outcome: SubagentOutcome): void => {
        options?.signal?.removeEventListener('abort', onAbort)
        const index = state.waiters.indexOf(finish)
        if (index >= 0) state.waiters.splice(index, 1)
        resolve(outcome)
      }
      const onAbort = (): void => {
        finish({ kind: 'cancelled' })
      }
      options?.signal?.addEventListener('abort', onAbort, { once: true })
      state.waiters.push(finish)
    })
  }

  private settle(state: RunState, outcome: SubagentOutcome): void {
    if (state.outcome !== null) return
    state.outcome = outcome
    const waiters = [...state.waiters]
    state.waiters.length = 0
    for (const waiter of waiters) waiter(outcome)
  }

  private settleById(id: string, outcome: SubagentOutcome): void {
    const state = this.runs.get(id)
    if (state !== undefined) this.settle(state, outcome)
  }
}
