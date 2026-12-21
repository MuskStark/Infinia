import type { Clock } from '@infinia/v2-protocol'

/**
 * The in-memory job registry of the built-in email server's archive card
 * (specs/mail R28): `archive_start` answers a `jobId` at once while the
 * collect runs in the background of the host process; `archive_status` both
 * polls the state and drains the progress lines after the caller's cursor;
 * `archive_cancel` sets the cancel bit the run observes through its
 * `AbortSignal`. Finished jobs stay queryable for 30 minutes, then a sweep
 * (run on access and on a clock timer at finish time) drops them. The clock
 * is injected so tests drive time by hand.
 */

export type EmailJobStatus = 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED'

/** The per-job progress lines the log ring keeps at most. */
export const EMAIL_JOB_LOG_RING_SIZE = 1000

/** How long a finished job stays queryable before the sweep drops it (R28). */
export const EMAIL_JOB_KEEP_MS = 30 * 60 * 1000

/** The handle the started run receives (the R28 cancel bit is the signal). */
export interface EmailJobRun {
  readonly id: string
  /** Aborted by `cancel`; the run stops and the job lands CANCELLED. */
  readonly signal: AbortSignal
  /** Appends one progress line to the cursor-drained log ring. */
  log(line: string): void
  /** Stores the job's result; `status` reports it once the job is DONE. */
  setResult(result: Record<string, unknown>): void
}

/** The `archive_status` answer body (specs/mail 接口). */
export interface EmailJobStatusView {
  jobId: string
  status: EmailJobStatus
  done: boolean
  /** The log lines after the requested cursor, oldest first. */
  logs: string[]
  /** The cursor to pass on the next poll. */
  cursor: number
  /** Progress lines the ring already dropped (a lagging poller missed them). */
  droppedLogs: number
  elapsedMs: number
  result?: Record<string, unknown>
  error?: string
}

export interface EmailJobRegistryOptions {
  /** Log lines kept per job (oldest dropped first); default {@link EMAIL_JOB_LOG_RING_SIZE}. */
  ringSize?: number
  /** How long finished jobs stay queryable; default {@link EMAIL_JOB_KEEP_MS}. */
  keepMs?: number
}

interface InternalJob {
  id: string
  controller: AbortController
  status: EmailJobStatus
  startedAt: number
  finishedAt: number | null
  logs: string[]
  dropped: number
  result: Record<string, unknown> | undefined
  error: string | undefined
  settled: Promise<void>
  settle: () => void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class EmailJobRegistry {
  private readonly jobs = new Map<string, InternalJob>()
  private counter = 0
  private readonly ringSize: number
  private readonly keepMs: number

  constructor(private readonly clock: Clock, options: EmailJobRegistryOptions = {}) {
    this.ringSize = options.ringSize ?? EMAIL_JOB_LOG_RING_SIZE
    this.keepMs = options.keepMs ?? EMAIL_JOB_KEEP_MS
  }

  /**
   * Starts `run` in the background and answers its id at once (R28). When
   * the run settles, the job lands DONE (with its result, if the run set
   * one) — unless the signal was aborted meanwhile, which always wins as
   * CANCELLED; an uncancelled rejection lands FAILED with the error message.
   */
  start(kind: string, run: (job: EmailJobRun) => Promise<void>): string {
    this.sweep()
    this.counter += 1
    const id = `job-${kind}-${this.counter}`
    const controller = new AbortController()
    let settle!: () => void
    const settled = new Promise<void>((resolve) => {
      settle = resolve
    })
    const job: InternalJob = {
      id,
      controller,
      status: 'RUNNING',
      startedAt: this.clock.now(),
      finishedAt: null,
      logs: [],
      dropped: 0,
      result: undefined,
      error: undefined,
      settled,
      settle,
    }
    this.jobs.set(id, job)
    const runJob: EmailJobRun = {
      id,
      signal: controller.signal,
      log: (line) => this.appendLog(job, line),
      setResult: (result) => {
        job.result = result
      },
    }
    void Promise.resolve()
      .then(() => run(runJob))
      .then(
        () => this.finish(job, controller.signal.aborted ? 'CANCELLED' : 'DONE'),
        (error: unknown) =>
          this.finish(job, controller.signal.aborted ? 'CANCELLED' : 'FAILED', messageOf(error)),
      )
    return id
  }

  /**
   * The job's state plus every log line after `cursor` (R28: the poll
   * doubles as the log drain). Unknown ids answer `null` — the caller turns
   * that into `JOB_NOT_FOUND`.
   */
  status(jobId: string, cursor = 0): EmailJobStatusView | null {
    this.sweep()
    const job = this.jobs.get(jobId)
    if (job === undefined) return null
    const from = Math.max(cursor, job.dropped)
    const view: EmailJobStatusView = {
      jobId: job.id,
      status: job.status,
      done: job.status !== 'RUNNING',
      logs: job.logs.slice(from - job.dropped),
      cursor: job.dropped + job.logs.length,
      droppedLogs: job.dropped,
      elapsedMs: (job.finishedAt ?? this.clock.now()) - job.startedAt,
    }
    if (job.status === 'DONE' && job.result !== undefined) view.result = job.result
    if (job.error !== undefined) view.error = job.error
    return view
  }

  /**
   * Sets the cancel bit (R28) of a RUNNING job — `true`; an unknown or
   * already finished job answers `false` (the caller answers
   * `JOB_NOT_RUNNING`).
   */
  cancel(jobId: string): boolean {
    this.sweep()
    const job = this.jobs.get(jobId)
    if (job === undefined || job.status !== 'RUNNING') return false
    job.controller.abort()
    return true
  }

  /** Resolves once the job settles (or at once when unknown / already done). */
  settled(jobId: string): Promise<void> {
    return this.jobs.get(jobId)?.settled ?? Promise.resolve()
  }

  /** Drops every finished job whose keep window has elapsed. */
  sweep(): void {
    const cutoff = this.clock.now() - this.keepMs
    for (const [jobId, job] of this.jobs) {
      if (job.status !== 'RUNNING' && job.finishedAt !== null && job.finishedAt <= cutoff) {
        this.jobs.delete(jobId)
      }
    }
  }

  private appendLog(job: InternalJob, line: string): void {
    job.logs.push(line)
    const overflow = job.logs.length - this.ringSize
    if (overflow > 0) {
      job.logs.splice(0, overflow)
      job.dropped += overflow
    }
  }

  private finish(job: InternalJob, status: EmailJobStatus, error?: string): void {
    if (job.status !== 'RUNNING') return
    job.status = status
    job.finishedAt = this.clock.now()
    job.error = error
    if (status !== 'DONE') job.result = undefined
    this.clock.setTimeout(() => this.sweep(), this.keepMs)
    job.settle()
  }
}
