import type { Logger, MemorySettings } from '@infinia/v2-protocol'

import { extractMemories } from './extraction.js'
import type { ExtractedFact, ExtractionScope, MemoryExtractorPort } from './extraction.js'

/**
 * The extraction policy coordinator (specs/memory/SPEC.md R11, card C29):
 * one background extraction per app, fed by the host's turn-terminal
 * observer. Only COMPLETED turns schedule work (E21), the setting gates the
 * run (E22), each turn triggers at most once, and the queue holds at most
 * three pending jobs — a fourth is dropped (E23). No I/O here: the model via
 * {@link MemoryExtractorPort}, the transcript, the dedupe names and the
 * storage all arrive as injected callbacks, so a slow extraction never
 * delays the turn's completion path (the observer returns synchronously).
 */

/** Queue capacity (R11/E23): running + at most three pending; the rest drop. */
export const EXTRACTION_MAX_PENDING = 3
/** Bounded memory of already-triggered turn ids (R11: once per turn). */
const SEEN_TURN_LIMIT = 512

export interface ExtractionJobOutcome {
  sessionId: string
  turnId: string
  status: 'completed' | 'failed' | 'cancelled'
}

/** What a queued extraction carries: the terminal status served its gate. */
interface ExtractionJob {
  sessionId: string
  turnId: string
}

export interface MemoryExtractionSchedulerDeps {
  /**
   * The model seam: one port per extraction, or a per-session factory when
   * the host resolves the session's own model (R13). The scheduler calls it
   * at run time, never on the turn path.
   */
  extractor: MemoryExtractorPort | ((sessionId: string) => MemoryExtractorPort)
  /** Fresh read of the extraction settings (R11; `memory.autoExtract*`). */
  settings: () => Promise<MemorySettings>
  /** Builds the last-turn transcript (host: from the session log). */
  transcript: (sessionId: string, turnId: string) => Promise<string>
  /** Existing entry names of the target scope for the R12 dedupe. specs/
   * projects R4 (card P2): the session id rides along so the host keys the
   * project scope by the SESSION's workspace root. */
  existing: (scope: ExtractionScope, sessionId: string) => Promise<readonly string[]>
  /** Persists accepted facts (host: `MemoryService` + the R14 ledger). */
  store: (facts: readonly ExtractedFact[], scope: ExtractionScope, sessionId: string) => Promise<void>
  /** Absent → failures are silent (tests); the turn path never learns. */
  logger?: Logger | undefined
}

export class MemoryExtractionScheduler {
  private readonly deps: MemoryExtractionSchedulerDeps
  private readonly seenTurns = new Set<string>()
  private readonly pending: ExtractionJob[] = []
  private running = false
  private readonly idleWaiters: Array<() => void> = []

  constructor(deps: MemoryExtractionSchedulerDeps) {
    this.deps = deps
  }

  /**
   * The turn-terminal observer (R11): synchronous, never throws, never
   * awaits — failed/cancelled turns return immediately (E21), completed ones
   * enqueue one background run and return at once.
   */
  onTurnTerminal(outcome: ExtractionJobOutcome): void {
    if (outcome.status !== 'completed') return
    // Once per turn (R11): record synchronously so two terminal notifications
    // for the same turn can never both enqueue.
    if (this.seenTurns.has(outcome.turnId)) return
    this.seenTurns.add(outcome.turnId)
    if (this.seenTurns.size > SEEN_TURN_LIMIT) {
      const oldest = this.seenTurns.values().next().value
      if (oldest !== undefined) this.seenTurns.delete(oldest)
    }
    this.pending.push({ sessionId: outcome.sessionId, turnId: outcome.turnId })
    if (this.pending.length > EXTRACTION_MAX_PENDING) {
      // Over capacity: drop the newest (E23) — no merge, no error.
      this.pending.pop()
      return
    }
    void this.drain()
  }

  /** Resolves when no extraction is running and none is pending (tests). */
  whenIdle(): Promise<void> {
    if (!this.running && this.pending.length === 0) return Promise.resolve()
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve)
    })
  }

  /** Pending count (tests/observability). */
  pendingCount(): number {
    return this.pending.length
  }

  /** Runs queued jobs one at a time until the queue empties (R11/E23). */
  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.pending.length > 0) {
        const job = this.pending.shift()
        if (job === undefined) break
        await this.runOne(job)
      }
    } finally {
      this.running = false
      if (this.pending.length === 0) {
        for (const resolve of this.idleWaiters.splice(0)) resolve()
      }
    }
  }

  /** One background extraction (R11/R12): every failure is swallowed. */
  private async runOne(job: ExtractionJob): Promise<void> {
    try {
      const settings = await this.deps.settings()
      if (!settings.autoExtract) return
      const scope: ExtractionScope = settings.autoExtractScope
      const transcript = await this.deps.transcript(job.sessionId, job.turnId)
      if (transcript.trim() === '') return
      const existing = await this.deps.existing(scope, job.sessionId)
      const extractor =
        typeof this.deps.extractor === 'function' ? this.deps.extractor(job.sessionId) : this.deps.extractor
      const facts = await extractMemories(
        { sessionId: job.sessionId, transcript, scope, existing },
        extractor,
        new AbortController().signal,
      )
      if (facts.length === 0) return
      await this.deps.store(facts, scope, job.sessionId)
    } catch (error) {
      // R11: extraction failures never surface to the turn path.
      this.deps.logger?.warn('memory extraction failed', {
        sessionId: job.sessionId,
        turnId: job.turnId,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
