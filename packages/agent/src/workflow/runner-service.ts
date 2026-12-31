import type {
  Clock,
  CreateWorkflowBody,
  Event,
  ImportWorkflowBody,
  JsonValue,
  Logger,
  ResumeRunBody,
  Run,
  RunList,
  RunTrigger,
  SandboxLevel,
  StartRunBody,
  StorePort,
  UpdateWorkflowBody,
  Workflow,
  WorkflowList,
  WorkflowTemplate,
  WorkflowTemplateList,
} from '@infinia/v2-protocol'

import type { ApprovalPolicy, UserRule } from '../permission/index.js'
import { allowAlwaysRule, appendRule } from '../permission/rules.js'
import { ToolRegistry } from '../tools/registry.js'
import type { ToolContext } from '../tools/types.js'

import { compileWorkflow } from './compile.js'
import { WorkflowEngine } from './engine.js'
import { WORKFLOW_TEMPLATES } from './engine-templates.js'
import type { ResolveModel } from './engine-llm.js'
import { startFieldDefs, validateRunInput } from './model.js'
import type { CompiledPlan, ToolSchemaInfo } from './model.js'
import { WorkflowError, WorkflowRunStore } from './run-store.js'
import type { WorkflowRunRecord } from './run-store.js'
import type { WorkflowDiagnostic } from './diagnostics.js'
import type { PendingRunApproval } from './engine-execution.js'
import { EMPTY_GRAPH, decodeWorkflow, storedDescription, type StoredWorkflow } from './workflow-record.js'

/**
 * WorkflowService (S-10/S-11, card R2.8b): the service seam behind the
 * server's `WorkflowRoutesDeps` — workflow CRUD over `StorePort`, compile on
 * every save (UNKNOWN_TOOL and friends surface as `details.errors[]`), run
 * start with start-field validation (E18) and the budget gate (R20), run
 * lookup/cancel/resume, and the approval hand-off for the next card. The
 * run-delivery entry (`startRunForTrigger`) is the shape the scheduler card
 * wires behind `ScheduleRoutesDeps.fireSchedule`. Domain failures are coded
 * `WorkflowError`s; HTTP mapping stays in the server layer.
 */

/** Key prefix of persisted workflow resources. */
export const WORKFLOWS_ITEM_PREFIX = 'workflows/item/'

/** R5 pagination parameters, structurally the server route's `PageQuery`. */
export interface WorkflowListQuery {
  cursor?: string | undefined
  limit: number
}

/** Union answered by every seam method that validates before persisting. */
export type WorkflowCompileResult<T> = { ok: true; resource: T } | { ok: false; errors: WorkflowDiagnostic[] }

export interface WorkflowServiceDeps {
  store: StorePort
  clock: Clock
  registry: ToolRegistry
  /** Tool ports handed to executed steps (pruned per run sandbox). */
  ports: ToolContext['ports']
  workspaceRoot: string
  logger?: Logger
  /** Approval policy of runs (S-03); default on-request. */
  policy?: ApprovalPolicy
  /**
   * User rules consulted by the run-time permission decision. Either a live
   * array (an `allow-always` run decision appends to it after persisting the
   * rule with `appendRule`) or a getter over such an array, so the
   * composition root can own the table without handing it over mid-construction.
   */
  rules?: UserRule[] | (() => UserRule[])
  /**
   * `chat.defaultSandbox` (S-10 R19); default workspace-write. A getter is
   * accepted so the composition root can track settings patches live.
   */
  defaultSandbox?: SandboxLevel | (() => SandboxLevel | null)
  /** Live frame publication (SSE host). */
  onFrame?: (runId: string, frame: Event) => void
  /** Approval seam: the run's `approval.requested` frame as it lands. */
  onApprovalRequired?: (runId: string, frame: Event) => void
  /** Optional parallel-step cap for the engine. */
  concurrency?: number
  /** R20 budget gate (same thresholds as sending a message); false → 429. */
  checkBudget?: () => boolean | Promise<boolean>
  /**
   * Served templates (R2.8c); defaults to the engine's built-in trio. The
   * composition root passes the adapters' shipped catalog.
   */
  templates?: readonly WorkflowTemplate[]
  /** Id generators (test seam); defaults are `w_`/`r_` time+counter ids. */
  generateWorkflowId?: () => string
  generateRunId?: () => string
  /** Live-run gate (S-10 R31〔2026-12-29 补〕): past this many live runs, a start rejects with `BUDGET_EXHAUSTED`. */
  maxLiveRuns?: number
  /** R26: model resolution for `llm` steps; absent → llm steps fail. */
  resolveModel?: ResolveModel
}

let idCounter = 0

function defaultId(prefix: string): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** Cursor pagination over a fully ordered list (R5; unknown cursor restarts). */
function page<T extends { id: string }>(
  items: readonly T[],
  query: WorkflowListQuery,
): { items: T[]; nextCursor: string | null } {
  let start = 0
  if (query.cursor !== undefined) {
    const index = items.findIndex((item) => item.id === query.cursor)
    if (index >= 0) start = index + 1
  }
  const slice = items.slice(start, start + query.limit)
  const last = slice[slice.length - 1]
  const nextCursor = start + slice.length < items.length && last !== undefined ? last.id : null
  return { items: [...slice], nextCursor }
}

export class WorkflowService {
  private readonly deps: WorkflowServiceDeps
  private readonly runStore: WorkflowRunStore
  private readonly engine: WorkflowEngine

  constructor(deps: WorkflowServiceDeps) {
    this.deps = deps
    this.runStore = new WorkflowRunStore({ store: deps.store, clock: deps.clock })
    this.engine = new WorkflowEngine({
      store: this.runStore,
      registry: deps.registry,
      clock: deps.clock,
      ports: deps.ports,
      workspaceRoot: deps.workspaceRoot,
      ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
      ...(deps.policy !== undefined ? { policy: deps.policy } : {}),
      ...(deps.rules !== undefined ? { rules: deps.rules } : {}),
      ...(deps.concurrency !== undefined ? { concurrency: deps.concurrency } : {}),
      ...(deps.resolveModel !== undefined ? { resolveModel: deps.resolveModel } : {}),
      onFrame: (frame) => deps.onFrame?.(frame.sessionId, frame),
      onApprovalRequired: (frame) => deps.onApprovalRequired?.(frame.sessionId, frame),
    })
  }

  // --- workflow CRUD (WorkflowRoutesDeps) -----------------------------------

  async listWorkflows(query: WorkflowListQuery): Promise<WorkflowList> {
    const keys = await this.deps.store.list(WORKFLOWS_ITEM_PREFIX)
    const workflows: Workflow[] = []
    for (const key of keys) {
      const stored = decodeWorkflow(await this.deps.store.get(key))
      if (stored !== null) workflows.push(stored)
    }
    workflows.sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1,
    )
    return page(workflows, query)
  }

  async createWorkflow(body: CreateWorkflowBody): Promise<WorkflowCompileResult<Workflow>> {
    // `graph` is optional on create (S-15): an absent graph stores an empty
    // canvas, which compiles no steps and fails at run start with NO_START.
    const graph = body.graph ?? EMPTY_GRAPH
    if (body.graph !== undefined) {
      const errors = this.compileErrors(graph)
      if (errors.length > 0) return { ok: false, errors }
    }
    const now = this.nowIso()
    const stored: StoredWorkflow = {
      id: this.deps.generateWorkflowId?.() ?? defaultId('w'),
      name: body.name,
      // ui-workflow R1/R18〔卡 W6〕: empty string stores as absent (「—」placeholder).
      ...storedDescription(body.description),
      graph,
      createdAt: now,
      updatedAt: now,
    }
    await this.deps.store.set(WORKFLOWS_ITEM_PREFIX + stored.id, stored as unknown as JsonValue)
    return { ok: true, resource: { ...stored } }
  }

  async getWorkflow(workflowId: string): Promise<Workflow> {
    const stored = await this.requireStored(workflowId)
    return { ...stored }
  }

  async updateWorkflow(workflowId: string, body: UpdateWorkflowBody): Promise<WorkflowCompileResult<Workflow>> {
    const existing = await this.requireStored(workflowId)
    const errors = this.compileErrors(body.graph)
    if (errors.length > 0) return { ok: false, errors }
    // Whole replace (PUT): an absent or empty description clears the saved one,
    // so the record is rebuilt instead of spread from `existing`.
    const stored: StoredWorkflow = {
      id: existing.id,
      name: body.name,
      ...storedDescription(body.description),
      graph: body.graph,
      createdAt: existing.createdAt,
      updatedAt: this.nowIso(),
    }
    await this.deps.store.set(WORKFLOWS_ITEM_PREFIX + workflowId, stored as unknown as JsonValue)
    return { ok: true, resource: { ...stored } }
  }

  async deleteWorkflow(workflowId: string): Promise<void> {
    const deleted = await this.deps.store.delete(WORKFLOWS_ITEM_PREFIX + workflowId)
    if (!deleted) throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${workflowId}" is recorded`)
  }

  async listWorkflowTemplates(query: WorkflowListQuery): Promise<WorkflowTemplateList> {
    return page(this.deps.templates ?? WORKFLOW_TEMPLATES, query)
  }

  /** `POST /workflows/import` — the `{name, graph}` subset after the gate (R21). */
  async importWorkflow(body: ImportWorkflowBody): Promise<WorkflowCompileResult<Workflow>> {
    return this.createWorkflow(body)
  }

  // --- runs (WorkflowRoutesDeps) ---------------------------------------------

  /** `POST /workflows/:id/runs` — validates, persists and starts a manual run. */
  async startRun(workflowId: string, body: StartRunBody): Promise<WorkflowCompileResult<Run>> {
    return this.beginRun({
      workflowId,
      input: body.input ?? {},
      sandbox: body.sandbox,
      trigger: 'manual',
    })
  }

  /**
   * The delivery entry the scheduler card wires behind
   * `ScheduleRoutesDeps.fireSchedule` (and the `workflow` tool behind
   * trigger `"tool"`): the same pipeline as `startRun` with an explicit
   * trigger. Coded throws: WORKFLOW_NOT_FOUND, BUDGET_EXHAUSTED and
   * UNPROCESSABLE_WORKFLOW_INVALID (input/graph validation failure).
   */
  async startRunForTrigger(request: {
    workflowId: string
    input?: JsonValue
    sandbox?: SandboxLevel
    trigger: RunTrigger
  }): Promise<Run> {
    const result = await this.beginRun({
      workflowId: request.workflowId,
      input: request.input ?? {},
      sandbox: request.sandbox,
      trigger: request.trigger,
    })
    if (!result.ok) {
      throw new WorkflowError(
        'UNPROCESSABLE_WORKFLOW_INVALID',
        `run request failed validation: ${result.errors[0]?.code ?? 'UNKNOWN'}`,
        result.errors,
      )
    }
    return result.resource
  }

  async listRuns(workflowId: string, query: WorkflowListQuery): Promise<RunList> {
    const ids = await this.runStore.runIdsOfWorkflow(workflowId)
    const runs: Run[] = []
    for (const id of ids) {
      const run = await this.runStore.resource(id)
      if (run !== null) runs.push(run)
    }
    runs.reverse() // newest first (start order reversed = startedAt descending)
    return page(runs, query)
  }

  async getRun(runId: string): Promise<Run> {
    const run = await this.runStore.resource(runId)
    if (run === null) throw new WorkflowError('RUN_NOT_FOUND', `no run named "${runId}" is recorded`)
    return run
  }

  async cancelRun(runId: string): Promise<void> {
    const run = await this.runStore.resource(runId)
    if (run === null) throw new WorkflowError('RUN_NOT_FOUND', `no run named "${runId}" is recorded`)
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled') {
      throw new WorkflowError('RUN_FINISHED_CONFLICT', `run "${runId}" already finished as ${run.status}`)
    }
    await this.engine.cancel(runId)
  }

  /**
   * `POST /runs/:id/resume` (S-11 R13/R14 + card R2.8b): forks a failed (or
   * cancelled) run — inherits workflowId/input/sandbox, seeds the completed
   * outputs up to the cut step, re-executes from the failure point. The new
   * run records `resumedFrom`; non-failed sources raise `RESUME_CONFLICT`.
   */
  async resumeRun(runId: string, body: ResumeRunBody): Promise<Run> {
    const source = await this.runStore.get(runId)
    const fold = source !== null ? await this.runStore.fold(runId) : null
    if (source === null || fold === null) {
      throw new WorkflowError('RUN_NOT_FOUND', `no run named "${runId}" is recorded`)
    }
    if (fold.status !== 'failed' && fold.status !== 'cancelled') {
      throw new WorkflowError('RESUME_CONFLICT', `only failed or cancelled runs resume; run "${runId}" is ${fold.status}`)
    }
    const steps = source.plan.steps
    let cutExclusive: number
    if (body.fromStepId !== undefined) {
      const index = steps.findIndex((step) => step.stepId === body.fromStepId)
      if (index < 0) {
        throw new WorkflowError('RESUME_CONFLICT', `step "${body.fromStepId}" is not in the plan of run "${runId}"`)
      }
      cutExclusive = index + 1 // the named step's completed output is reused
    } else {
      const failedIndex = steps.findIndex((step) => fold.steps.get(step.stepId)?.status === 'failed')
      if (failedIndex >= 0) cutExclusive = failedIndex // the failed step re-executes
      else {
        const firstOpen = steps.findIndex((step) => fold.steps.get(step.stepId)?.status !== 'completed')
        cutExclusive = firstOpen < 0 ? 0 : firstOpen
      }
    }
    const seeded: string[] = []
    const outputs: Record<string, JsonValue> = {}
    for (let i = 0; i < cutExclusive; i += 1) {
      const step = steps[i]
      if (step === undefined) continue
      const output = source.outputs[step.stepId]
      if (fold.steps.get(step.stepId)?.status !== 'completed' || output === undefined) continue
      seeded.push(step.stepId)
      outputs[step.stepId] = output
    }
    const result = await this.beginRun({
      workflowId: source.workflowId,
      input: source.input,
      sandbox: source.sandbox,
      trigger: 'manual',
      resumedFrom: runId,
      plan: source.plan,
      seeded,
      outputs,
    })
    if (!result.ok) {
      throw new WorkflowError(
        'UNPROCESSABLE_WORKFLOW_INVALID',
        `resumed run failed validation: ${result.errors[0]?.code ?? 'UNKNOWN'}`,
      )
    }
    return result.resource
  }

  /** Approval seam for the wiring card: settle the run's pending approval. */
  async resumeRunAfterApproval(
    runId: string,
    stepId: string,
    decision: 'allow-once' | 'allow-always' | 'deny',
  ): Promise<void> {
    await this.engine.resumeAfterApproval(runId, stepId, decision)
  }

  /**
   * Approval wiring (R2.8c): the pending run approval addressed by id, as the
   * `POST /approvals/:id` fallback needs. `null` when no live run holds it.
   */
  findPendingApproval(approvalId: string): PendingRunApproval | null {
    return this.engine.findPendingApproval(approvalId)
  }

  /** Every pending approval of one run, in suspension order (R2.8c). */
  pendingApprovalsOfRun(runId: string): PendingRunApproval[] {
    return this.engine.pendingApprovalsOfRun(runId)
  }

  /**
   * Approval wiring (R2.8c, S-10 R12): settles the pending approval named by
   * its `approvalId`. `allow-always` first persists a project rule via
   * `appendRule` and appends it to the live rules table, mirroring the
   * session-side contract (plan §3.4); without a usable workspace the
   * decision degrades to allow-once (the engine never offers allow-always
   * when unbound, so this path only fires for a racing workspace change).
   * Unknown ids raise `APPROVAL_NOT_FOUND`.
   */
  async resolveRunApproval(approvalId: string, decision: 'allow-once' | 'allow-always' | 'deny'): Promise<void> {
    const pending = this.engine.findPendingApproval(approvalId)
    if (pending === null) {
      throw new WorkflowError('APPROVAL_NOT_FOUND', `no pending approval "${approvalId}" exists in any run`)
    }
    if (decision === 'allow-always') await this.persistAllowAlwaysRule(pending)
    await this.engine.resumeAfterApproval(pending.runId, pending.stepId, decision)
  }

  /** Persists the allow-always rule and makes it effective immediately. */
  private async persistAllowAlwaysRule(pending: PendingRunApproval): Promise<void> {
    const rule = allowAlwaysRule(pending.tool, pending.key)
    try {
      await appendRule(this.deps.ports.fs, this.deps.workspaceRoot, rule, this.deps.logger)
    } catch (error) {
      this.deps.logger?.warn('allow-always could not persist a project rule; applying it once instead', {
        approvalId: pending.approvalId,
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }
    const live = typeof this.deps.rules === 'function' ? this.deps.rules() : this.deps.rules
    live?.push(rule)
  }

  /** Startup recovery: interrupted runs become failed/INTERRUPTED (E17). */
  async recover(): Promise<string[]> {
    return this.runStore.recover()
  }

  // --- internals --------------------------------------------------------------

  private async requireStored(workflowId: string): Promise<StoredWorkflow> {
    const stored = decodeWorkflow(await this.deps.store.get(WORKFLOWS_ITEM_PREFIX + workflowId))
    if (stored === null) throw new WorkflowError('WORKFLOW_NOT_FOUND', `no workflow named "${workflowId}" is recorded`)
    return stored
  }

  /** The registry catalog turns on the tool-existence diagnostics (UNKNOWN_TOOL). */
  private catalog(): ToolSchemaInfo[] {
    return this.deps.registry.snapshot().map((entry) => ({ name: entry.name, parameters: entry.parameters }))
  }

  private compileErrors(graph: unknown): WorkflowDiagnostic[] {
    const compiled = compileWorkflow(graph, this.catalog())
    return compiled.ok ? [] : compiled.errors
  }

  private async beginRun(request: {
    workflowId: string
    input: JsonValue
    sandbox?: SandboxLevel | undefined
    trigger: RunTrigger
    resumedFrom?: string | undefined
    plan?: CompiledPlan | undefined
    seeded?: readonly string[] | undefined
    outputs?: Record<string, JsonValue> | undefined
  }): Promise<WorkflowCompileResult<Run>> {
    const stored = await this.requireStored(request.workflowId)
    // S-10 R31〔2026-12-29 补 · 安全审查〕: the live-run gate, before any
    // compile or record write; concurrent starts may overshoot by one.
    if (this.deps.maxLiveRuns !== undefined && this.engine.liveCount() >= this.deps.maxLiveRuns) {
      throw new WorkflowError('BUDGET_EXHAUSTED', `the run capacity of ${this.deps.maxLiveRuns} live runs is exhausted`)
    }
    // R20: the budget gate precedes any compile work or record write (E19).
    if (this.deps.checkBudget !== undefined && !(await this.deps.checkBudget())) {
      throw new WorkflowError('BUDGET_EXHAUSTED', 'the session budget is exhausted')
    }
    let plan = request.plan
    if (plan === undefined) {
      const compiled = compileWorkflow(stored.graph, this.catalog())
      if (!compiled.ok) return { ok: false, errors: compiled.errors }
      plan = compiled.plan
    }
    const inputErrors = validateRunInput(startFieldDefs(stored.graph), request.input)
    if (inputErrors.length > 0) return { ok: false, errors: inputErrors }
    const defaultSandbox =
      typeof this.deps.defaultSandbox === 'function' ? (this.deps.defaultSandbox() ?? undefined) : this.deps.defaultSandbox
    const record: WorkflowRunRecord = {
      id: this.deps.generateRunId?.() ?? defaultId('r'),
      workflowId: stored.id,
      input: request.input,
      sandbox: request.sandbox ?? defaultSandbox ?? 'workspace-write',
      trigger: request.trigger,
      plan,
      startedAt: this.nowIso(),
      outputs: request.outputs ?? {},
    }
    if (request.resumedFrom !== undefined) record.resumedFrom = request.resumedFrom
    await this.runStore.create(record)
    // Seeded steps (resume) get their completed frames before the engine
    // runs, so the new run's log folds exactly like the source's completed
    // prefix and `runResource` can answer immediately.
    for (const stepId of request.seeded ?? []) {
      const output = record.outputs[stepId]
      if (output === undefined) continue
      await this.runStore.appendFrame(record.id, {
        ts: this.nowIso(),
        sessionId: record.id,
        turnId: null,
        type: 'run.step.updated',
        payload: { runId: record.id, stepId, status: 'completed', output },
      })
    }
    void this.engine
      .execute(record, { seeded: request.seeded ?? [] })
      .catch(() => {})
    const run = await this.runStore.resource(record.id)
    if (run === null) throw new WorkflowError('RUN_NOT_FOUND', `run "${record.id}" vanished immediately after start`)
    return { ok: true, resource: run }
  }

  private nowIso(): string {
    return new Date(this.deps.clock.now()).toISOString()
  }
}
