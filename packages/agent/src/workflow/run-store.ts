import type {
  Clock,
  Event,
  JsonValue,
  Run,
  RunStatus,
  RunStepStatus,
  RunTrigger,
  SandboxLevel,
  SessionEventInput,
  StorePort,
} from '@infinia/v2-protocol'
import { RunTriggerSchema } from '@infinia/v2-protocol'

import { isPlainObject } from './model.js'
import type { CompiledPlan } from './model.js'
import type { WorkflowDiagnostic } from './diagnostics.js'

/**
 * Run record persistence (S-10 §运行记录持久化, card R2.8b). The full record
 * (S-15 Run fields + the internal plan/sandbox/trigger/outputs) lives under
 * one `StorePort` key per run; an ordered per-workflow index gives the run
 * list its cursor. Event frames are appended to a log keyed by the run id —
 * the same mechanism as session logs, an independent namespace (S-10 R16).
 * The dynamic Run fields (status, steps, timestamps) fold out of that log;
 * `Run.error` rides the record because the `run.updated` payload is closed
 * (S-10 R14). Startup recovery marks interrupted runs failed (E17).
 */

/** Key prefix of per-run records. */
export const RUNS_ITEM_PREFIX = 'runs/item/'
/** Key prefix of the per-workflow run index (start order, zero-padded). */
export const RUNS_BY_WORKFLOW_PREFIX = 'runs/by-workflow/'
/** Zero-padding width of the index key so key order equals start order. */
export const RUN_INDEX_KEY_WIDTH = 20

/** The persisted record: protocol Run fields plus the engine's internals. */
export interface WorkflowRunRecord {
  id: string
  workflowId: string
  input: JsonValue
  /** Permission level of every tool step (S-10 R19). */
  sandbox: SandboxLevel
  /** `manual` / `schedule` / `tool` (S-10 记录字段). */
  trigger: RunTrigger
  /** The compiled plan; persisted so restarts can show and resume the run. */
  plan: CompiledPlan
  startedAt: string
  /** Set on forked/resumed runs; points at the source run id (S-11 R14). */
  resumedFrom?: string
  /** Full step outputs by stepId; run-log frames carry the trimmed copy. */
  outputs: Record<string, JsonValue>
  /** Terminal failure (STEP_FAILED/INTERRUPTED/…); `Run.error` folds from here. */
  error?: { code: string; message: string }
}

/** Folded state of one step. */
export interface RunStepFold {
  status: RunStepStatus
  output?: JsonValue | undefined
  /** R24: written by the step's `running` frame; `skipped` steps carry none. */
  startedAt?: string | undefined
  /** R24: written by the step's terminal frame; `skipped` steps carry none. */
  finishedAt?: string | undefined
}

/** The Run resource state folded from the run log (S-10 §事件). */
export interface RunFold {
  status: RunStatus
  /** Last started or approval-pending step id; null when absent/terminal. */
  currentStep: string | null
  startedAt: string | null
  finishedAt: string | null
  steps: Map<string, RunStepFold>
}

/** Coded domain errors (S-15 error table; HTTP mapping stays in the server). */
export type WorkflowErrorCode =
  | 'WORKFLOW_NOT_FOUND'
  | 'RUN_NOT_FOUND'
  | 'RUN_FINISHED_CONFLICT'
  | 'RESUME_CONFLICT'
  | 'APPROVAL_NOT_FOUND'
  | 'BUDGET_EXHAUSTED'
  | 'UNPROCESSABLE_WORKFLOW_INVALID'

/**
 * Error with a stable machine-readable code, mirroring the session domain.
 * Validation failures (S-10 compile diagnostics or start-input codes) ride
 * along in `diagnostics` so callers like the `workflow` tool can tell
 * `INPUT_REQUIRED`/`INPUT_TYPE` (→ `VALIDATION`) from graph failures.
 */
export class WorkflowError extends Error {
  readonly code: WorkflowErrorCode
  readonly diagnostics?: WorkflowDiagnostic[]

  constructor(code: WorkflowErrorCode, message: string, diagnostics?: WorkflowDiagnostic[]) {
    super(message)
    this.name = 'WorkflowError'
    this.code = code
    if (diagnostics !== undefined) this.diagnostics = diagnostics
  }
}

const TERMINAL_RUN: readonly RunStatus[] = ['completed', 'failed', 'cancelled']

export function isTerminalRunStatus(status: RunStatus): boolean {
  return TERMINAL_RUN.includes(status)
}

/** Folds run frames over the plan's step list (S-10 R14, R15). Pure. */
export function foldRunLog(frames: readonly Event[], plan: CompiledPlan): RunFold {
  const steps = new Map<string, RunStepFold>(plan.steps.map((step) => [step.stepId, { status: 'pending' }]))
  let status: RunStatus = 'running'
  let currentStep: string | null = null
  let startedAt: string | null = null
  let finishedAt: string | null = null
  for (const frame of frames) {
    if (startedAt === null) startedAt = frame.ts
    if (frame.type === 'run.updated') {
      status = frame.payload.status as RunStatus
      currentStep = frame.payload.currentStep ?? null
      if (isTerminalRunStatus(status)) finishedAt = frame.ts
      continue
    }
    if (frame.type === 'run.step.updated') {
      const output = frame.payload.output
      const status = frame.payload.status as RunStepStatus
      const previous = steps.get(frame.payload.stepId)
      // R24〔2026-12-14 补〕: `startedAt` rides the running frame, `finishedAt`
      // the terminal one; a skipped step carries neither, so a skip clears both.
      const startedAt = frame.payload.startedAt ?? (status === 'skipped' ? undefined : previous?.startedAt)
      const finishedAt = frame.payload.finishedAt ?? (status === 'skipped' ? undefined : previous?.finishedAt)
      steps.set(frame.payload.stepId, {
        status,
        ...(output !== undefined ? { output: output as JsonValue } : {}),
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(finishedAt !== undefined ? { finishedAt } : {}),
      })
    }
  }
  return { status, currentStep, startedAt, finishedAt, steps }
}

/** Merges the record with its fold into the S-15 Run resource. */
export function runResource(record: WorkflowRunRecord, fold: RunFold): Run {
  const steps = record.plan.steps.map((step) => {
    const folded = fold.steps.get(step.stepId)
    const status = folded?.status ?? 'pending'
    const output = folded?.output
    const startedAt = folded?.startedAt
    const finishedAt = folded?.finishedAt
    return {
      stepId: step.stepId,
      status,
      ...(output !== undefined ? { output } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(finishedAt !== undefined ? { finishedAt } : {}),
    }
  })
  const run: Run = {
    id: record.id,
    workflowId: record.workflowId,
    status: fold.status,
    sandbox: record.sandbox,
    trigger: record.trigger,
    input: record.input,
    steps,
    startedAt: fold.startedAt ?? record.startedAt,
  }
  if (fold.finishedAt !== null) run.finishedAt = fold.finishedAt
  if (record.resumedFrom !== undefined) run.resumedFrom = record.resumedFrom
  if (record.error !== undefined) run.error = record.error
  return run
}

/** Lenient decode of a stored record; unreadable values read as absent. */
function decodeRecord(raw: JsonValue | null): WorkflowRunRecord | null {
  if (!isPlainObject(raw)) return null
  const { id, workflowId, input, sandbox, trigger, plan, startedAt, outputs } = raw
  if (
    typeof id !== 'string' ||
    typeof workflowId !== 'string' ||
    typeof startedAt !== 'string' ||
    !isPlainObject(plan) ||
    !Array.isArray(plan.steps) ||
    !isPlainObject(outputs)
  ) {
    return null
  }
  const record: WorkflowRunRecord = {
    id,
    workflowId,
    input: (input ?? null) as JsonValue,
    sandbox: (sandbox === 'read-only' || sandbox === 'full-access' ? sandbox : 'workspace-write') as SandboxLevel,
    // Decoded through the protocol enum so every trigger (webhook included) survives a round trip.
    trigger: RunTriggerSchema.safeParse(trigger).success ? (trigger as RunTrigger) : 'manual',
    plan: plan as unknown as CompiledPlan,
    startedAt,
    outputs: outputs as Record<string, JsonValue>,
  }
  if (typeof raw.resumedFrom === 'string') record.resumedFrom = raw.resumedFrom
  if (isPlainObject(raw.error) && typeof raw.error.code === 'string' && typeof raw.error.message === 'string') {
    record.error = { code: raw.error.code, message: raw.error.message }
  }
  return record
}

export interface WorkflowRunStoreOptions {
  store: StorePort
  clock: Clock
}

/**
 * The run-record store over `StorePort`. Every state change persists the
 * record first, then appends its frame (S-10 R15) — the write order the
 * restart recovery relies on.
 */
export class WorkflowRunStore {
  private readonly store: StorePort
  readonly clock: Clock

  constructor(options: WorkflowRunStoreOptions) {
    this.store = options.store
    this.clock = options.clock
  }

  /**
   * Persists a new record and appends its per-workflow index entry. The index
   * seq comes from the store's atomic counter (S-10 R31〔2026-12-29 补 ·
   * 安全审查〕: the counter key sits outside the index prefix, so concurrent
   * creates can no longer race a read-modify-write over the key list); the
   * lazy seed adopts the legacy derive-from-key-count seq on the first call
   * after an upgrade.
   */
  async create(record: WorkflowRunRecord): Promise<void> {
    await this.save(record)
    const prefix = this.indexPrefix(record.workflowId)
    const seq = await this.store.nextCounter(this.indexCounterKey(record.workflowId), async () => {
      const existing = await this.store.list(prefix)
      return existing.length
    })
    await this.store.set(`${prefix}${String(seq).padStart(RUN_INDEX_KEY_WIDTH, '0')}`, record.id)
  }

  /** Overwrites the record (S-10 R15: durable on resolve). */
  async save(record: WorkflowRunRecord): Promise<void> {
    await this.store.set(RUNS_ITEM_PREFIX + record.id, record as unknown as JsonValue)
  }

  /** The stored record, or null. */
  async get(runId: string): Promise<WorkflowRunRecord | null> {
    return decodeRecord(await this.store.get(RUNS_ITEM_PREFIX + runId))
  }

  /** Run ids of one workflow in start order (index key order). */
  async runIdsOfWorkflow(workflowId: string): Promise<string[]> {
    const keys = await this.store.list(this.indexPrefix(workflowId))
    const ids: string[] = []
    for (const key of keys) {
      const value = await this.store.get(key)
      if (typeof value === 'string') ids.push(value)
    }
    return ids
  }

  /** Appends one frame to the run's log and returns it with its assigned `seq`. */
  async appendFrame(runId: string, frame: SessionEventInput): Promise<Event> {
    const seq = await this.store.append(runId, frame)
    return { ...frame, seq }
  }

  /** All frames of the run log in seq order. */
  async frames(runId: string): Promise<Event[]> {
    return this.store.read(runId)
  }

  /** Folds the run's log; unknown runs read as null. */
  async fold(runId: string): Promise<RunFold | null> {
    const record = await this.get(runId)
    if (record === null) return null
    return foldRunLog(await this.store.read(runId), record.plan)
  }

  /** The S-15 Run resource (record + fold), or null when unknown. */
  async resource(runId: string): Promise<Run | null> {
    const record = await this.get(runId)
    if (record === null) return null
    return runResource(record, foldRunLog(await this.store.read(runId), record.plan))
  }

  /**
   * Startup recovery (S-10 持久化, E17): non-terminal runs become
   * `failed`/`INTERRUPTED`, their non-completed steps `skipped`; finished
   * records stay untouched. Resolves the marked run ids.
   */
  async recover(): Promise<string[]> {
    const keys = await this.store.list(RUNS_ITEM_PREFIX)
    const marked: string[] = []
    for (const key of keys) {
      const record = decodeRecord(await this.store.get(key))
      if (record === null) continue
      const fold = foldRunLog(await this.store.read(record.id), record.plan)
      if (isTerminalRunStatus(fold.status)) continue
      for (const step of record.plan.steps) {
        const state = fold.steps.get(step.stepId)
        if (state?.status === 'completed') continue
        await this.appendFrame(record.id, {
          ts: this.nowIso(),
          sessionId: record.id,
          turnId: null,
          type: 'run.step.updated',
          payload: { runId: record.id, stepId: step.stepId, status: 'skipped' },
        })
      }
      record.error = { code: 'INTERRUPTED', message: 'run was interrupted by a restart' }
      await this.save(record)
      await this.appendFrame(record.id, {
        ts: this.nowIso(),
        sessionId: record.id,
        turnId: null,
        type: 'run.updated',
        payload: { runId: record.id, status: 'failed' },
      })
      marked.push(record.id)
    }
    return marked
  }

  private indexPrefix(workflowId: string): string {
    return `${RUNS_BY_WORKFLOW_PREFIX}${workflowId}/`
  }

  /**
   * The index seq counter's key: the workflow's index directory name without
   * the trailing slash — an ordinary kv key outside the index prefix, so the
   * counter never lists as an index entry (S-10 R31〔2026-12-29 补〕).
   */
  private indexCounterKey(workflowId: string): string {
    return `${RUNS_BY_WORKFLOW_PREFIX}${workflowId}`
  }

  private nowIso(): string {
    return new Date(this.clock.now()).toISOString()
  }
}
