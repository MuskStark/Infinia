import { JsonValueSchema } from '@infinia/v2-protocol'
import type { ApprovalResolution, Clock, ClockTimer, Event, JsonValue, Logger } from '@infinia/v2-protocol'

import { evaluate } from '../permission/index.js'
import type { ApprovalPolicy, UserRule } from '../permission/index.js'
import { trimToolOutput } from '../tools/result.js'
import { ToolRegistry } from '../tools/registry.js'
import { trimPortsFor } from '../tools/sandbox-ports.js'
import type { ToolContext } from '../tools/types.js'

import type { CompiledStep } from './model.js'
import { approvalRequestedFrame, approvalResolvedFrame, FrameEmitter, runUpdatedFrame, runUsageFrame, stepUpdatedFrame } from './engine-frames.js'
import { isStepReady, newExecution, pendingView, finalizeCancelledOffline, toJsonValue, templateContextOf, finalizeCancelledRun, finishRun, runConditionStep } from './engine-execution.js'
import type { ApprovalWait, Execution, PendingRunApproval, PreparedStep, RunTransitionSeam } from './engine-execution.js'
import { LlmStepRunner } from './engine-llm.js'
import type { ResolveModel } from './engine-llm.js'
import { ApprovalTimeouts, DEFAULT_APPROVAL_TIMEOUT_MS } from './engine-approval-timeout.js'
import { isTerminalRunStatus, WorkflowError } from './run-store.js'
import type { WorkflowRunRecord, WorkflowRunStore } from './run-store.js'
import { renderTemplate } from './template.js'

/**
 * Workflow execution engine (S-10 §执行语义/§审批暂停, cards R2.8b/R2.8c).
 * Consumes a `CompiledPlan`: ready steps launch in parallel up to the optional
 * concurrency cap; conditions activate one side; failures apply `onFailure`;
 * step timeouts cancel the tool via its signal. No I/O here: tools run through
 * the `ToolRegistry` and a sandbox-pruned `ToolContext`, time comes from the
 * injected `Clock`, persistence through the `WorkflowRunStore`. Approvals: the
 * engine suspends before an `ask` step and resumes through `resumeAfterApproval`.
 */

/** The three user decisions of an approval (S-03/S-15 `Approval.decision`). */
type ApprovalDecision = ApprovalResolution['decision']

/** No-op logger for runs created without one (ToolContext requires a logger). */
const noopLogger: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => noopLogger }
export interface WorkflowEngineDeps {
  store: WorkflowRunStore
  registry: ToolRegistry
  clock: Clock
  /** Tool ports of the composition root; pruned per run sandbox (plan §3.5). */
  ports: ToolContext['ports']
  workspaceRoot: string
  logger?: Logger
  /** Approval policy of runs (S-10 R12 via the S-03 table); default on-request. */
  policy?: ApprovalPolicy
  /** User rules for the permission decision; re-read per decision (live). */
  rules?: readonly UserRule[] | (() => readonly UserRule[])
  /** Optional parallel-step cap; absent = unlimited (S-10 §并发). */
  concurrency?: number
  /** Live frame publication (SSE host). */
  onFrame?: (frame: Event) => void
  /** Approval seam: called with the `approval.requested` frame as it lands. */
  onApprovalRequired?: (frame: Event) => void
  /** R23 approval-timeout budget in ms; default 120 000 (S-10 R23). Injectable for tests. */
  approvalTimeoutMs?: number
  /** R26: default-model chat resolution for `llm` steps; absent → they fail. */
  resolveModel?: ResolveModel
}

export class WorkflowEngine {
  private readonly deps: WorkflowEngineDeps
  private readonly live = new Map<string, Execution>()
  private readonly emitter: FrameEmitter
  private readonly approvalTimeouts: ApprovalTimeouts
  private readonly llm: LlmStepRunner
  private readonly transitions: RunTransitionSeam

  constructor(deps: WorkflowEngineDeps) {
    this.deps = deps
    this.emitter = new FrameEmitter({
      store: deps.store,
      onFrame: deps.onFrame,
      onApprovalRequired: deps.onApprovalRequired,
    })
    this.llm = new LlmStepRunner({
      clock: deps.clock,
      ...(deps.resolveModel !== undefined ? { resolveModel: deps.resolveModel } : {}),
      hooks: {
        base: (exec) => this.base(exec),
        emit: (exec, frame) => this.emit(exec, frame),
        complete: (exec, step, output) => this.completeStep(exec, step, output),
        fail: (exec, step, error) => this.failStep(exec, step, error),
      },
    })
    this.approvalTimeouts = new ApprovalTimeouts(
      deps.clock,
      deps.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS,
      {
        emit: (exec, frame) => this.emit(exec, frame),
        base: (exec) => this.base(exec),
        failStep: (exec, step, error) => this.failStep(exec, step, error),
        ensureLoop: (exec) => this.ensureLoop(exec),
        wake: (exec) => this.wake(exec),
      },
    )
    this.transitions = {
      store: deps.store,
      emit: (exec, frame) => this.emit(exec, frame),
      base: (exec) => this.base(exec),
    }
  }

  /** Live runs (executing or suspended) — the start gate's number (S-10 R31〔2026-12-29 补〕). */
  liveCount(): number {
    return this.live.size
  }

  /**
   * Runs the plan to a terminal state, or resolves early when the run
   * suspends awaiting approval. `seeded` (resume, S-11 R13) names steps that
   * start completed with their recorded outputs; seeding flips their state.
   */
  async execute(record: WorkflowRunRecord, options: { seeded?: readonly string[] } = {}): Promise<void> {
    const existing = this.live.get(record.id)
    if (existing !== undefined) return existing.loopPromise ?? Promise.resolve()
    const exec = newExecution(record, () => this.deps.clock.now())
    for (const stepId of options.seeded ?? []) exec.states.set(stepId, 'completed')
    this.live.set(record.id, exec)
    await this.emit(exec, runUpdatedFrame(this.base(exec), record.id, 'running'))
    return this.ensureLoop(exec)
  }

  /**
   * Cancels a non-terminal run (S-10 状态机): running tools receive the abort
   * signal, pending approvals resolve deny/cancel, open steps are recorded
   * skipped, the run ends `cancelled`. Finished runs raise conflict.
   */
  async cancel(runId: string): Promise<void> {
    const record = await this.deps.store.get(runId)
    if (record === null) throw new WorkflowError('RUN_NOT_FOUND', `no run named "${runId}" is recorded`)
    const fold = await this.deps.store.fold(runId)
    if (fold !== null && isTerminalRunStatus(fold.status)) {
      throw new WorkflowError('RUN_FINISHED_CONFLICT', `run "${runId}" already finished as ${fold.status}`)
    }
    const exec = this.live.get(runId)
    if (exec === undefined) {
      // No live execution (crashed process before recovery): finalize from the log.
      await finalizeCancelledOffline(this.deps.store, record, () => this.nowIso())
      return
    }
    exec.cancelled = true
    exec.controller.abort()
    this.approvalTimeouts.disarmAll(exec) // R23: no timer survives a cancel.
    for (const wait of exec.approvals.values()) {
      await this.emit(exec, approvalResolvedFrame(this.base(exec), wait.approvalId, 'deny', 'cancel'))
    }
    exec.approvals.clear()
    this.wake(exec)
    if (exec.loopPromise !== null) await exec.loopPromise
    else await finalizeCancelledRun(this.transitions, exec)
    this.live.delete(runId)
  }

  /**
   * Approval seam (S-10 §审批暂停/恢复): settles the pending approval of
   * `stepId` — allow continues the step, deny fails it `PERMISSION_DENIED`
   * and applies its failure strategy.
   */
  async resumeAfterApproval(
    runId: string,
    stepId: string,
    decision: ApprovalDecision,
  ): Promise<void> {
    const exec = this.live.get(runId)
    if (exec === undefined) {
      throw new WorkflowError('APPROVAL_NOT_FOUND', `run "${runId}" has no pending approval`)
    }
    const wait = exec.approvals.get(stepId)
    if (wait === undefined) {
      throw new WorkflowError('APPROVAL_NOT_FOUND', `step "${stepId}" of run "${runId}" has no pending approval`)
    }
    exec.approvals.delete(stepId)
    this.approvalTimeouts.disarm(exec, stepId) // R23: a user decision ends the wait now.
    await this.emit(exec, approvalResolvedFrame(this.base(exec), wait.approvalId, decision, 'user'))
    await this.emit(exec, runUpdatedFrame(this.base(exec), runId, 'running'))
    if (decision === 'deny') {
      this.failStep(exec, wait.step, {
        code: 'PERMISSION_DENIED',
        message: `PERMISSION_DENIED: step "${stepId}" was denied by the approval decision`,
      })
    } else {
      this.launchPrepared(exec, wait)
    }
    const promise = this.ensureLoop(exec)
    this.wake(exec)
    return promise
  }

  /** The pending approval with this id, across every live run (R2.8c). */
  findPendingApproval(approvalId: string): PendingRunApproval | null {
    for (const [runId, exec] of this.live) {
      for (const [stepId, wait] of exec.approvals) {
        if (wait.approvalId === approvalId) return pendingView(runId, stepId, wait)
      }
    }
    return null
  }

  /** Every pending approval of one run, in suspension order (R2.8c). */
  pendingApprovalsOfRun(runId: string): PendingRunApproval[] {
    const exec = this.live.get(runId)
    const views: PendingRunApproval[] = []
    if (exec === undefined) return views
    for (const [stepId, wait] of exec.approvals) views.push(pendingView(runId, stepId, wait))
    return views
  }

  // --- scheduling loop ------------------------------------------------------

  private ensureLoop(exec: Execution): Promise<void> {
    if (exec.loopActive && exec.loopPromise !== null) return exec.loopPromise
    const promise = this.driveLoop(exec)
    exec.loopActive = true
    exec.loopPromise = promise
    return promise
  }

  private async driveLoop(exec: Execution): Promise<void> {
    try {
      for (;;) {
        if (exec.cancelled) break
        this.startReady(exec)
        if (exec.inFlight === 0) break
        await new Promise<void>((resolve) => {
          exec.wake = resolve
        })
      }
      if (exec.cancelled) await finalizeCancelledRun(this.transitions, exec)
      else if (exec.approvals.size === 0) {
        await finishRun(this.transitions, exec)
        this.live.delete(exec.record.id)
      }
      // Pending approvals + nothing in flight: suspended in awaiting-approval
      // until resumeAfterApproval re-enters the loop.
    } finally {
      exec.loopActive = false
      exec.loopPromise = null
    }
  }

  /** Launches every ready step, respecting the optional concurrency cap. */
  private startReady(exec: Execution): void {
    if (exec.cancelled || exec.stopped !== null || exec.approvals.size > 0) return
    const cap = this.deps.concurrency
    for (const step of exec.record.plan.steps) {
      if (cap !== undefined && exec.inFlight >= cap) break
      if (exec.inFlightSteps.has(step.stepId)) continue
      if (!isStepReady(exec, step)) continue
      this.launch(exec, step)
    }
  }

  private launch(exec: Execution, step: CompiledStep): void {
    exec.inFlight += 1
    exec.inFlightSteps.add(step.stepId)
    void this.runStep(exec, step)
      .catch(() => {})
      .finally(() => {
        exec.inFlight -= 1
        exec.inFlightSteps.delete(step.stepId)
        this.wake(exec)
      })
  }

  /** Launches a tool step that already passed its ask decision (approval seam). */
  private launchPrepared(exec: Execution, prepared: PreparedStep): void {
    exec.inFlight += 1
    exec.inFlightSteps.add(prepared.step.stepId)
    void this.runToolPhase(exec, prepared.step, prepared)
      .catch(() => {})
      .finally(() => {
        exec.inFlight -= 1
        exec.inFlightSteps.delete(prepared.step.stepId)
        this.wake(exec)
      })
  }

  private async runStep(exec: Execution, step: CompiledStep): Promise<void> {
    if (exec.cancelled) return
    exec.states.set(step.stepId, 'running')
    const base = this.base(exec)
    // R24: entering `running` writes the step's startedAt (ISO, from the clock).
    await this.emit(exec, stepUpdatedFrame(base, exec.record.id, step.stepId, 'running', { startedAt: base.ts }))
    if (step.kind === 'condition') {
      await runConditionStep(exec, step, {
        fail: (e, s, error) => this.failStep(e, s, error),
        complete: (e, s, output) => this.completeStep(e, s, output),
      })
    } else if (step.kind === 'llm') {
      await this.llm.run(exec, step) // R26: no approval pause, model spend → run.usage.
    } else {
      await this.runToolPhase(exec, step)
    }
  }

  // --- step bodies ----------------------------------------------------------

  /** Renders, decides, and executes a tool step; `prepared` skips the front half. */
  private async runToolPhase(exec: Execution, step: CompiledStep, prepared?: PreparedStep): Promise<void> {
    let payload: PreparedStep
    if (prepared !== undefined) {
      payload = prepared
    } else {
      const preparedStep = await this.prepareToolStep(exec, step)
      if (preparedStep === null) return // failed, paused for approval, or cancelled
      payload = preparedStep
    }
    await this.executePrepared(exec, payload)
  }

  /** Template render + schema validation + permission decision (S-10 R6). */
  private async prepareToolStep(exec: Execution, step: CompiledStep): Promise<PreparedStep | null> {
    const rendered = renderTemplate(step.params ?? {}, templateContextOf(exec))
    if (!rendered.ok) {
      this.failStep(exec, step, { code: rendered.code, message: `step "${step.stepId}": ${rendered.message}` })
      return null
    }
    const tool = this.deps.registry.get(step.tool ?? '')
    if (tool === undefined) {
      this.failStep(exec, step, {
        code: 'UNKNOWN_TOOL',
        message: `step "${step.stepId}": no tool named "${step.tool ?? ''}" is registered`,
      })
      return null
    }
    const checked = tool.inputSchema.safeParse(rendered.value)
    if (!checked.success) {
      const issue = checked.error.issues[0]
      const path = (issue?.path ?? []).map(String).join('.')
      this.failStep(exec, step, {
        code: 'VALIDATION',
        message: `step "${step.stepId}": VALIDATION: invalid input for "${path === '' ? tool.name : path}": ${issue?.message ?? 'schema mismatch'}`,
      })
      return null
    }
    const input: unknown = checked.data
    const target = tool.target?.(input) ?? tool.name
    const callId = `${exec.record.id}:${step.stepId}:${exec.callCounter}`
    exec.callCounter += 1
    const verdict = evaluate({
      tool: tool.name,
      capability: tool.capability,
      key: target,
      sandbox: exec.record.sandbox,
      policy: this.deps.policy ?? 'on-request',
      rules: this.resolveRules(),
    })
    if (verdict === 'deny') {
      this.failStep(exec, step, {
        code: 'PERMISSION_DENIED',
        message: `step "${step.stepId}": PERMISSION_DENIED: "${tool.name}" is denied by the permission policy`,
      })
      return null
    }
    if (verdict === 'ask') {
      await this.pauseForApproval(exec, step, { step, tool, input, callId, target, effect: tool.capability.effect })
      return null
    }
    return { step, tool, input, callId, target, effect: tool.capability.effect }
  }

  /** Approval seam (S-10 §审批暂停): suspend before the step, emit the request. */
  private async pauseForApproval(exec: Execution, step: CompiledStep, prepared: PreparedStep): Promise<void> {
    const approvalId = `a_${exec.record.id}_${exec.approvalCounter}`
    exec.approvalCounter += 1
    const command = prepared.effect === 'execute' ? prepared.target : undefined
    const request = {
      title: `Run ${prepared.tool.name}`,
      reason: `${prepared.effect}/${prepared.tool.capability.scope} requires approval under ${exec.record.sandbox}`,
      ...(command !== undefined ? { command } : {}),
    }
    const wait: ApprovalWait = { ...prepared, approvalId, request }
    exec.approvals.set(step.stepId, wait)
    // allow-always is only offered when a workspace root exists to hold the
    // rule (S-03 R14; the composition root passes '' when unbound).
    const options: ApprovalDecision[] =
      this.deps.workspaceRoot === '' ? ['allow-once', 'deny'] : ['allow-once', 'allow-always', 'deny']
    await this.emit(exec, approvalRequestedFrame(this.base(exec), { approvalId, callId: prepared.callId, ...request, options }))
    await this.emit(exec, runUpdatedFrame(this.base(exec), exec.record.id, 'awaiting-approval', step.stepId))
    this.approvalTimeouts.arm(exec, wait) // R23: the wait self-resolves deny/timeout.
  }

  /** Runs the approved/allowed tool call under a timeout (S-10 R13). */
  private async executePrepared(exec: Execution, prepared: PreparedStep): Promise<void> {
    const { step } = prepared
    const controller = new AbortController()
    const onRunAbort = (): void => {
      controller.abort()
    }
    if (exec.controller.signal.aborted) controller.abort()
    else exec.controller.signal.addEventListener('abort', onRunAbort, { once: true })
    let timedOut = false
    const timer: ClockTimer = this.deps.clock.setTimeout(() => {
      timedOut = true
      controller.abort()
      this.failStep(exec, step, {
        code: 'STEP_TIMEOUT',
        message: `step "${step.stepId}" timed out after ${step.timeoutMs}ms`,
      })
    }, step.timeoutMs)
    try {
      const context: ToolContext = {
        sessionId: exec.record.id,
        turnId: exec.record.id,
        callId: prepared.callId,
        workspaceRoot: this.deps.workspaceRoot,
        grantedPaths: [],
        signal: controller.signal,
        log: this.deps.logger?.child({ runId: exec.record.id }) ?? noopLogger,
        ports: trimPortsFor(this.deps.ports, exec.record.sandbox),
        // R21 (card C34): the run's own map — C9 guard applies (E20).
        readState: exec.readState,
        // S-10 R22: run-caused model spend lands in the run log.
        reportUsage: (usage) => {
          void this.emit(exec, runUsageFrame(this.base(exec), exec.record.id, usage)).catch(() => {})
        },
      }
      const result = await prepared.tool.execute(prepared.input, context)
      if (timedOut || exec.cancelled || exec.states.get(step.stepId) !== 'running') return
      if (result.ok) {
        await this.completeStep(exec, step, toJsonValue(result.output))
      } else {
        this.failStep(exec, step, result.error)
      }
    } catch (error) {
      if (timedOut || exec.cancelled || exec.states.get(step.stepId) !== 'running') return
      const message = error instanceof Error ? error.message : String(error)
      const code =
        typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'STEP_FAILED'
      this.failStep(exec, step, { code, message })
    } finally {
      timer.cancel()
      exec.controller.signal.removeEventListener('abort', onRunAbort)
    }
  }

  // --- state transitions ----------------------------------------------------

  /** Completes a step, persists its output and lets its outgoing edges resolve. */
  private async completeStep(exec: Execution, step: CompiledStep, output: JsonValue): Promise<void> {
    exec.states.set(step.stepId, 'completed')
    exec.outputs[step.stepId] = output
    exec.record.outputs[step.stepId] = output
    await this.deps.store.save(exec.record)
    const base = this.base(exec)
    const visible = toJsonValue(trimToolOutput(output))
    // R24: reaching a terminal state writes the step's finishedAt.
    await this.emit(
      exec,
      stepUpdatedFrame(base, exec.record.id, step.stepId, 'completed', { output: visible, finishedAt: base.ts }),
    )
  }

  /** Marks a step failed and applies its failure strategy (S-10 §失败策略). */
  private failStep(exec: Execution, step: CompiledStep, error: { code: string; message: string }): void {
    if (exec.cancelled || exec.states.get(step.stepId) !== 'running') return
    exec.states.set(step.stepId, 'failed')
    // Both are best-effort bookkeeping on a run that is already failing: a
    // rejected one must stay rejected, never surface as an unhandled rejection.
    void this.deps.store.save(exec.record).catch(() => {})
    void this.emit(
      exec,
      stepUpdatedFrame(this.base(exec), exec.record.id, step.stepId, 'failed', { finishedAt: this.nowIso() }),
    ).catch(() => {})
    if (step.onFailure === 'stop') {
      if (exec.stopped === null) exec.stopped = { stepId: step.stepId, message: error.message }
    }
    // `goto` needs no bookkeeping: its error edge resolves through the failed state in `isStepReady` (S-10 激活).
    this.wake(exec)
  }

  // --- frame plumbing -------------------------------------------------------
  /** The live user-rules table, resolved fresh per decision. */
  private resolveRules(): readonly UserRule[] {
    const rules = this.deps.rules
    return typeof rules === 'function' ? rules() : (rules ?? [])
  }

  private base(exec: Execution): { ts: string; sessionId: string; turnId: null } {
    return { ts: this.nowIso(), sessionId: exec.record.id, turnId: null }
  }

  private emit(exec: Execution, frame: Parameters<FrameEmitter['emit']>[0]): Promise<void> {
    return this.emitter.emit(frame)
  }

  private wake(exec: Execution): void {
    const resolve = exec.wake
    exec.wake = null
    resolve?.()
  }

  private nowIso(): string {
    return new Date(this.deps.clock.now()).toISOString()
  }
}
