/**
 * The shapes of the incremental usage fold (S-15 「系统」`GET /api/v1/usage`):
 * the per-log position and day buckets the service advances and the windowed
 * summaries read. Types and empty-value helpers only — no behaviour.
 */

export interface TokenTotals {
  inputTokens: number
  outputTokens: number
}
/** Run-attributed spend of one day bucket (the `run.usage` frames only). */
export interface RunSpend extends TokenTotals {
  requests: number
}

/** Per-model totals inside one day bucket. */
export interface DayModelTotals extends TokenTotals {
  requests: number
}

/** One UTC day of folded usage, kept split by model for windowed queries. */
export interface DayBucket extends TokenTotals {
  turns: number
  /** Model requests counted into this day (session rounds + run requests). */
  requests: number
  models: Record<string, DayModelTotals>
  /** The run-attributed slice of this day (zeroed for session-only days). */
  runs: RunSpend
}

/** One timestamped model request, kept for the budget window (R20). */
export interface RecentEvent {
  /** Epoch ms of the request's completion (the frame `ts`). */
  atMs: number
  inputTokens: number
  outputTokens: number
}


/** Incremental fold position and buckets of one log (session or run). */
export interface SessionProgress {
  lastSeq: number
  /** Last `session.updated` `model` patch seen (null = follows the default). */
  model: string | null
  /** Last cumulative `usage.updated` values, for failed-turn deltas. */
  lastCumulative: TokenTotals | null
  /** Turn whose end frame has not been seen yet. */
  openTurnId: string | null
  /** `usage.updated` deltas accumulated inside the open turn. */
  openTurnDelta: TokenTotals
  /** 〔2026-12-13 补〕`{origin:"run"}` marker seen — a run-caused child. */
  originRun: boolean
  days: Record<string, DayBucket>
  /** Recent per-request events (oldest first), capped per log. */
  recent: RecentEvent[]
}

export function emptyTotals(): TokenTotals {
  return { inputTokens: 0, outputTokens: 0 }
}

export function emptyRunSpend(): RunSpend {
  return { inputTokens: 0, outputTokens: 0, requests: 0 }
}
