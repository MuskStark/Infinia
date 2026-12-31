import { z } from 'zod'

import type { Event, StorePort, UsageBreakdown, UsageSummary } from '@infinia/v2-protocol'

import type { BudgetUsageEvent } from '../workflow/budget.js'
import {
  emptyRunSpend,
  emptyTotals,
  type DayBucket,
  type RecentEvent,
  type RunSpend,
  type SessionProgress,
  type TokenTotals,
} from './fold-types.js'
import { indexCosts, withBreakdownCosts, withSummaryCosts, type PriceOf } from './cost.js'
import { summarize, summarizeBreakdown } from './summarize.js'

/**
 * Usage aggregation (S-15 「系统」`GET /api/v1/usage`, RULES R41 + R41a
 * 〔2026-12-13 补〕): folds per-day and per-model token usage out of the
 * session logs AND the run logs (which share the frame table under `r_` keys,
 * S-10 R16/R22). No I/O of its own — everything arrives through the injected
 * {@link StorePort}.
 *
 * Sources: `turn.completed` `usage` is authoritative for a completed turn's
 * tokens; a `failed`/`cancelled` turn contributes the delta of the cumulative
 * `usage.updated` frames inside it. A day is the UTC date of the frame `ts`;
 * the model of a frame is the log's last `session.updated` `model` patch
 * (`default` when none). Spend-based: rewound spend stays counted within one
 * cache lifetime; deleted logs — sessions and runs alike — drop from the
 * cache. `requests` counts actual model requests: one per `usage.updated`
 * round of an open turn, one per `run.usage` frame. A run-caused child (its
 * log carries the `{origin:"run"}` marker, S-10 R22) contributes NOTHING —
 * its spend is the run's `run.usage` frames, counted once; `runs` totals the
 * run-attributed part for the usage page.
 *
 * The fold is cached under one `StorePort` key and resumed per log from the
 * last processed `seq` — `truncate` keeps the store's seq high-water mark
 * (S-04 R4), so frames appended after a rewind always get seq values above
 * the cached position and are never missed.
 */

/** Single `StorePort` key holding the incremental fold cache. */
export const USAGE_CACHE_KEY = 'usage/cache'

/** Cache layout version; a mismatch discards the cached fold. v2〔2026-12-13
 * 补〕added the request counters, the origin marker, per-day run spend and the
 * recent-event rings — old caches re-fold from scratch (no migration). */
export const USAGE_CACHE_VERSION = 2

/**
 * Scan budget per `summary()` call (frames across all logs). The per-log fold
 * is streaming, so one oversized log still completes; the budget decides
 * whether the NEXT log is started in this call. Cached progress persists, so
 * repeated calls converge. Default 100000 — a fresh data directory scans fully
 * on the first call in practice.
 */
export const DEFAULT_MAX_FRAMES_PER_SUMMARY = 100_000

/**
 * 〔2026-12-13 补〕Per-log cap of the recent-event ring the budget window
 * reads (`recentEvents`): 2000 model requests cover the default 24 h window
 * many times over while bounding the cache at roughly 100 KiB per active log;
 * over the cap the OLDEST events drop, so a window longer than the ring's
 * coverage under-counts (the gate then opens earlier than strictly allowed).
 * Override via `recentEventsLimit`.
 */
export const DEFAULT_RECENT_EVENTS_PER_LOG = 2_000

/** Bucket for logs that never pin a model (they follow the default). */
export const DEFAULT_MODEL_BUCKET = 'default'

/** Error codes raised by the usage domain (S-15 error table). */
export type UsageErrorCode = 'INVALID_QUERY'

/** Error with a stable machine-readable `code` and offending query parameter. */
export class UsageError extends Error {
  readonly code: UsageErrorCode
  readonly path: string | undefined

  constructor(code: UsageErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'UsageError'
    this.code = code
    this.path = path
  }
}

interface UsageCache {
  version: number
  sessions: Record<string, SessionProgress>
}

const TotalsSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
})

const RunSpendSchema = TotalsSchema.extend({ requests: z.number().int().nonnegative() })

const DayModelSchema = TotalsSchema.extend({ requests: z.number().int().nonnegative() })
const DayBucketSchema = TotalsSchema.extend({
  turns: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  models: z.record(z.string(), DayModelSchema),
  runs: RunSpendSchema,
})

const RecentEventSchema = z.strictObject({
  atMs: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
})

const LogProgressSchema = z.strictObject({
  lastSeq: z.number().int().nonnegative(),
  model: z.string().nullable(),
  lastCumulative: TotalsSchema.nullable(),
  openTurnId: z.string().nullable(),
  openTurnDelta: TotalsSchema,
  originRun: z.boolean(),
  days: z.record(z.string(), DayBucketSchema),
  recent: z.array(RecentEventSchema),
})

const CacheSchema = z.strictObject({
  version: z.number(),
  sessions: z.record(z.string(), LogProgressSchema),
})

export interface UsageSummaryQuery {
  /** Inclusive `YYYY-MM-DD` lower bound (UTC day). Absent = no lower bound. */
  from?: string | undefined
  /** Inclusive `YYYY-MM-DD` upper bound (UTC day). Absent = no upper bound. */
  to?: string | undefined
}

export interface UsageServiceOptions {
  store: StorePort
  /** Scan budget per `summary()` call; see {@link DEFAULT_MAX_FRAMES_PER_SUMMARY}. */
  maxFramesPerSummary?: number | undefined
  /** Per-log recent-event ring cap; see {@link DEFAULT_RECENT_EVENTS_PER_LOG}. */
  recentEventsLimit?: number | undefined
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function emptyProgress(): SessionProgress {
  return {
    lastSeq: 0,
    model: null,
    lastCumulative: null,
    openTurnId: null,
    openTurnDelta: emptyTotals(),
    originRun: false,
    days: {},
    recent: [],
  }
}

/** Validates one bound; throws `INVALID_QUERY` at the offending parameter. */
function parseDayBound(raw: string | undefined, name: 'from' | 'to'): string | undefined {
  if (raw === undefined || raw === '') return undefined
  if (!DAY_PATTERN.test(raw)) {
    throw new UsageError('INVALID_QUERY', `'${name}' must be a YYYY-MM-DD date`, name)
  }
  return raw
}

/** The day bucket of one progress entry at `ts`, created on demand. */
function bucketOf(progress: SessionProgress, ts: string): DayBucket {
  const day = ts.slice(0, 10)
  const bucket = progress.days[day] ?? {
    inputTokens: 0,
    outputTokens: 0,
    turns: 0,
    requests: 0,
    models: {},
    runs: emptyRunSpend(),
  }
  progress.days[day] = bucket
  return bucket
}

/** Adds one usage amount to a log's day bucket, split by model. */
function addAmount(progress: SessionProgress, ts: string, totals: TokenTotals, turns: number, modelId?: string): void {
  const bucket = bucketOf(progress, ts)
  bucket.inputTokens += totals.inputTokens
  bucket.outputTokens += totals.outputTokens
  bucket.turns += turns
  const modelKey = modelId ?? progress.model ?? DEFAULT_MODEL_BUCKET
  const modelBucket = bucket.models[modelKey] ?? { inputTokens: 0, outputTokens: 0, requests: 0 }
  modelBucket.inputTokens += totals.inputTokens
  modelBucket.outputTokens += totals.outputTokens
  bucket.models[modelKey] = modelBucket
}

/** Counts one model request into a day bucket, attributed to `modelId`. */
function addRequest(progress: SessionProgress, ts: string, modelId: string | undefined): void {
  const bucket = bucketOf(progress, ts)
  bucket.requests += 1
  const modelKey = modelId ?? progress.model ?? DEFAULT_MODEL_BUCKET
  const modelBucket = bucket.models[modelKey] ?? { inputTokens: 0, outputTokens: 0, requests: 0 }
  modelBucket.requests += 1
  bucket.models[modelKey] = modelBucket
}


/** Appends one recent event, trimming the ring to its cap (oldest first). */
function pushRecent(progress: SessionProgress, ts: string, totals: TokenTotals, limit: number): void {
  progress.recent.push({ atMs: Date.parse(ts), inputTokens: totals.inputTokens, outputTokens: totals.outputTokens })
  if (progress.recent.length > limit) progress.recent.splice(0, progress.recent.length - limit)
}

/** Records one run-caused model request (S-10 R22 frame) into a run log's fold. */
function foldRunUsage(progress: SessionProgress, frame: Extract<Event, { type: 'run.usage' }>): void {
  const totals = { inputTokens: frame.payload.inputTokens, outputTokens: frame.payload.outputTokens }
  addAmount(progress, frame.ts, totals, 0, frame.payload.modelId)
  addRequest(progress, frame.ts, frame.payload.modelId)
  const bucket = bucketOf(progress, frame.ts)
  bucket.runs.inputTokens += totals.inputTokens
  bucket.runs.outputTokens += totals.outputTokens
  bucket.runs.requests += 1
}

/** Folds one frame into a log's progress (payload narrowed by the union); a
 * run-attributed child (origin marker) contributes no usage — the run's. */
function foldFrame(progress: SessionProgress, frame: Event, recentLimit: number): void {
  switch (frame.type) {
    case 'session.updated': {
      const patch = frame.payload.patch
      if (typeof patch === 'object' && patch !== null) {
        if ('model' in patch) {
          progress.model = typeof patch.model === 'string' ? patch.model : null
        }
        if (patch['origin'] === 'run') progress.originRun = true
      }
      break
    }
    case 'usage.updated': {
      if (progress.originRun) break
      const current = { inputTokens: frame.payload.inputTokens, outputTokens: frame.payload.outputTokens }
      // Every round of an open turn is one model request, whether or not the
      // cumulative baseline was computable (a fresh fold after a rewind/clear
      // starts without one — the request still happened).
      if (progress.openTurnId !== null) {
        addRequest(progress, frame.ts, undefined)
        pushRecent(progress, frame.ts, progress.lastCumulative !== null
          ? {
              inputTokens: Math.max(0, current.inputTokens - progress.lastCumulative.inputTokens),
              outputTokens: Math.max(0, current.outputTokens - progress.lastCumulative.outputTokens),
            }
          : emptyTotals(), recentLimit)
      }
      if (progress.openTurnId !== null && progress.lastCumulative !== null) {
        // Cumulative session totals only grow, so a negative delta means a
        // rewritten log — clamped to zero instead of inventing a refund.
        progress.openTurnDelta.inputTokens += Math.max(0, current.inputTokens - progress.lastCumulative.inputTokens)
        progress.openTurnDelta.outputTokens += Math.max(0, current.outputTokens - progress.lastCumulative.outputTokens)
      }
      progress.lastCumulative = current
      break
    }
    case 'turn.started': {
      progress.openTurnId = frame.payload.turnId
      progress.openTurnDelta = emptyTotals()
      break
    }
    case 'turn.completed': {
      if (!progress.originRun) addAmount(progress, frame.ts, frame.payload.usage, 1)
      if (progress.openTurnId === frame.payload.turnId) {
        progress.openTurnId = null
        progress.openTurnDelta = emptyTotals()
      }
      break
    }
    case 'turn.failed':
    case 'turn.cancelled': {
      if (progress.originRun) break
      if (progress.openTurnId === frame.payload.turnId) {
        // The turn never completed: count the rounds it did run (R41).
        const delta = progress.openTurnDelta
        if (delta.inputTokens > 0 || delta.outputTokens > 0) {
          addAmount(progress, frame.ts, delta, 0)
        }
        progress.openTurnId = null
        progress.openTurnDelta = emptyTotals()
      }
      break
    }
    case 'run.usage': {
      foldRunUsage(progress, frame)
      pushRecent(progress, frame.ts, { inputTokens: frame.payload.inputTokens, outputTokens: frame.payload.outputTokens }, recentLimit)
      break
    }
    default:
      break
  }
}

export class UsageService {
  private readonly store: StorePort
  private readonly maxFrames: number
  private readonly recentLimit: number
  /** Serializes readers so concurrent calls cannot race the cache. */
  private tail: Promise<unknown> = Promise.resolve()

  constructor(options: UsageServiceOptions) {
    this.store = options.store
    this.maxFrames = options.maxFramesPerSummary ?? DEFAULT_MAX_FRAMES_PER_SUMMARY
    this.recentLimit = options.recentEventsLimit ?? DEFAULT_RECENT_EVENTS_PER_LOG
  }

  /**
   * Aggregated usage over the window (both bounds inclusive, UTC days).
   * Advances the incremental cache first — the first call after a restart
   * folds every frame not yet processed; when the scan budget runs out
   * mid-way the summary covers the logs folded so far and the next call
   * resumes from the cached positions. `priceOf` (optional) adds the cost
   * rows of S-15 R52〔2026-12-26 补〕; without it the response is tokens only.
   */
  summary(query: UsageSummaryQuery = {}, priceOf?: PriceOf): Promise<UsageSummary> {
    const run = this.tail.then(async () => {
      const from = parseDayBound(query.from, 'from')
      const to = parseDayBound(query.to, 'to')
      if (from !== undefined && to !== undefined && from > to) {
        throw new UsageError('INVALID_QUERY', `'from' must not be after 'to'`, 'from')
      }
      const sessions = (await this.advance()).sessions
      // 〔2026-12-26 补〕S-15 R52: with a price source the current prices
      // are laid over the folded buckets at read time (usage/cost.ts).
      if (priceOf === undefined) return summarize(sessions, from, to)
      return withSummaryCosts(summarize(sessions, from, to), indexCosts(sessions, from, to, priceOf), priceOf)
    })
    this.tail = run.catch(() => {})
    return run
  }

  /**
   * 〔2026-12-13 补〕The analysis breakdown over the same window: per-day
   * per-model totals and the per-session totals behind the usage page's
   * analysis and 本地智能体观测 cards (S-15 R41b).
   */
  breakdown(query: UsageSummaryQuery = {}, priceOf?: PriceOf): Promise<UsageBreakdown> {
    const run = this.tail.then(async () => {
      const from = parseDayBound(query.from, 'from')
      const to = parseDayBound(query.to, 'to')
      if (from !== undefined && to !== undefined && from > to) {
        throw new UsageError('INVALID_QUERY', `'from' must not be after 'to'`, 'from')
      }
      const sessions = (await this.advance()).sessions
      if (priceOf === undefined) return summarizeBreakdown(sessions, from, to)
      return withBreakdownCosts(summarizeBreakdown(sessions, from, to), indexCosts(sessions, from, to, priceOf), priceOf)
    })
    this.tail = run.catch(() => {})
    return run
  }

  /**
   * 〔2026-12-13 补〕The timestamped per-request events the budget window
   * sums (`sumUsageWindow`): one per session round, one per `run.usage`
   * frame, capped per log. A read failure rejects — the gate treats that as
   * exhausted (R20, fail closed).
   */
  recentEvents(): Promise<BudgetUsageEvent[]> {
    const run = this.tail.then(async () => {
      const cache = await this.advance()
      const events: BudgetUsageEvent[] = []
      for (const progress of Object.values(cache.sessions)) events.push(...progress.recent)
      return events
    })
    this.tail = run.catch(() => {})
    return run
  }

  /** Advances the incremental cache and returns it (shared by both readers). */
  private async advance(): Promise<UsageCache> {
    const cache = await this.loadCache()
    const sessionIds = await this.store.listSessions()
    for (const sessionId of Object.keys(cache.sessions)) {
      // A deleted log (session or run) is gone — its cached spend drops with it.
      if (!sessionIds.includes(sessionId)) delete cache.sessions[sessionId]
    }
    let budget = this.maxFrames
    for (const sessionId of sessionIds) {
      const progress = cache.sessions[sessionId] ?? emptyProgress()
      const frames = await this.store.read(sessionId, { afterSeq: progress.lastSeq })
      // An up-to-date log costs no budget, so convergence is guaranteed
      // even when the previous call stopped exactly at the limit.
      if (frames.length === 0) continue
      budget -= frames.length
      for (const frame of frames) foldFrame(progress, frame, this.recentLimit)
      progress.lastSeq = frames[frames.length - 1]!.seq
      cache.sessions[sessionId] = progress
      if (budget <= 0) break
    }
    await this.store.set(USAGE_CACHE_KEY, CacheSchema.parse(cache))
    return cache
  }

  /** Reads the cache; anything unreadable (layout changed, corruption) is a fresh fold. */
  private async loadCache(): Promise<UsageCache> {
    const raw = await this.store.get(USAGE_CACHE_KEY)
    if (raw === null) return { version: USAGE_CACHE_VERSION, sessions: {} }
    const parsed = CacheSchema.safeParse(raw)
    if (!parsed.success || parsed.data.version !== USAGE_CACHE_VERSION) {
      return { version: USAGE_CACHE_VERSION, sessions: {} }
    }
    return parsed.data
  }
}
