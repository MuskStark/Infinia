import { JsonValueSchema } from '@infinia/v2-protocol'
import type { ClockTimer, Effect, JsonValue, SessionEventInput } from '@infinia/v2-protocol'

import { evaluateCondition } from './expr.js'
import { isPlainObject } from './model.js'
import type { CompiledStep, TemplateContext } from './model.js'
import { stepUpdatedFrame, runUpdatedFrame } from './engine-frames.js'
import type { FrameBase } from './engine-frames.js'
import { WorkflowRunStore } from './run-store.js'
import type { WorkflowRunRecord } from './run-store.js'
import { renderTemplate } from './template.js'
import { createReadFileStateMap } from '../tools/internal/read-state.js'
import type { ReadFileStateMap } from '../tools/internal/read-state.js'
import type { Tool } from '../tools/types.js'

/**
 * Live execution state and the readiness rule of the workflow engine
 * (S-10 §执行语义, card R2.8b). A step is ready when every incoming edge has
 * resolved — each edge either activated by a settled source (out/then/else
 * from a completed source, the error edge of a goto failure) or dead (its
 * source chose the other branch, failed without goto, or was skipped) — and
 * at least one edge activated. Unsettled sources block, so a join waits for
 * every branch that will run (E7) while an unselected condition side never
 * blocks (E5/E6).
 */

/** A tool step past its ask decision, ready to execute on approval. */
export interface PreparedStep {
  step: CompiledStep
  tool: Tool<unknown>
  input: unknown
  callId: string
  target: string
  effect: Effect
}

export interface ApprovalWait extends PreparedStep {
  approvalId: string
  /** The `approval.requested` payload pieces as emitted (discovery view). */
  request: { title: string; reason: string; command?: string }
}

/**
 * Caller-facing view of one pending run approval (card R2.8c): everything the
 * approval route and the allow-always rule writer need, addressed by
 * `approvalId` instead of (runId, stepId).
 */
export interface PendingRunApproval {
  approvalId: string
  runId: string
  stepId: string
  callId: string
  /** Tool name; the `tool` field of an allow-always rule (plan §3.4 R12). */
  tool: string
  /** Decision key; the `match` field of an allow-always rule. */
  key: string
  title: string
  reason: string
  command?: string
}

/** Builds the discovery view from a live wait entry. */
export function pendingView(runId: string, stepId: string, wait: ApprovalWait): PendingRunApproval {
  return {
    approvalId: wait.approvalId,
    runId,
    stepId,
    callId: wait.callId,
    tool: wait.tool.name,
    key: wait.target,
    title: wait.request.title,
    reason: wait.request.reason,
    ...(wait.request.command !== undefined ? { command: wait.request.command } : {}),
  }
}

export type StepState = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

/** Live state of one executing run. */
export interface Execution {
  record: WorkflowRunRecord
  controller: AbortController
  states: Map<string, StepState>
  outputs: Record<string, JsonValue>
  inFlight: number
  inFlightSteps: Set<string>
  approvals: Map<string, ApprovalWait>
  cancelled: boolean
  stopped: { stepId: string; message: string } | null
  callCounter: number
  approvalCounter: number
  wake: (() => void) | null
  loopActive: boolean
  loopPromise: Promise<void> | null
  emitQueue: Promise<void>
  /**
   * This run's read-file state (specs/workflow R21〔2026-12-04 补 · card
   * C34〕): created empty per run, handed to every step's ToolContext so the
   * C9 stale-edit guard applies inside workflows, dropped when the run ends —
   * runs are isolated, a later run never sees an earlier run's reads.
   */
  readState: ReadFileStateMap
  /**
   * The R23 approval-timeout timers by stepId (S-10 R23〔2026-12-14 补〕,
   * `engine-approval-timeout.ts`): armed while the approval is pending,
   * cancelled the moment it settles — allow/deny/cancel leave no timer behind.
   */
  approvalTimers: Map<string, ClockTimer>
}

/** Fresh execution state: every plan step pending, resume seeds completed. */
export function newExecution(record: WorkflowRunRecord, now: () => number = () => 0): Execution {
  const states = new Map<string, StepState>()
  for (const step of record.plan.steps) states.set(step.stepId, 'pending')
  return {
    record,
    controller: new AbortController(),
    states,
    outputs: { ...record.outputs },
    inFlight: 0,
    inFlightSteps: new Set<string>(),
    approvals: new Map(),
    cancelled: false,
    stopped: null,
    callCounter: 1,
    approvalCounter: 1,
    wake: null,
    loopActive: false,
    loopPromise: null,
    emitQueue: Promise.resolve(),
    readState: createReadFileStateMap(now),
    approvalTimers: new Map(),
  }
}

/**
 * The template context of one execution (S-10 §参数模板语法): the run input's
 * object form (a non-object input reads as `{}`) over the settled node
 * outputs.
 */
export function templateContextOf(exec: Execution): TemplateContext {
  const raw = exec.record.input
  const input = isPlainObject(raw) ? (raw as Record<string, JsonValue>) : {}
  return { input, nodes: exec.outputs }
}

/** The `then`/`else` outcome of a completed condition step, if it is one. */
export function branchOfOutput(outputs: Record<string, JsonValue>, stepId: string): 'then' | 'else' | undefined {
  const output = outputs[stepId]
  if (!isPlainObject(output)) return undefined
  const branch = output['branch']
  return branch === 'then' || branch === 'else' ? branch : undefined
}

/** Readiness of one step over the current execution state (S-10 R9). */
export function isStepReady(execution: Execution, step: CompiledStep): boolean {
  if (execution.states.get(step.stepId) !== 'pending') return false
  let activated = false
  for (const edge of step.incoming) {
    const source = execution.states.get(edge.from)
    if (source === undefined) {
      activated = true // start node: not a step, completes instantly
      continue
    }
    if (source === 'completed') {
      if (edge.fromPort === 'error') continue // dead: the source did not fail
      if (edge.fromPort === 'then' || edge.fromPort === 'else') {
        const branch = branchOfOutput(execution.outputs, edge.from)
        if (branch === edge.fromPort) activated = true
        continue // the unselected side is dead and never blocks (E5/E6)
      }
      activated = true
      continue
    }
    if (source === 'failed') {
      if (edge.fromPort === 'error') activated = true // goto error edge (E10)
      continue // a plain failure activates no out edge (S-10 激活)
    }
    if (source === 'skipped') continue // dead
    return false // running or pending source: unresolved
  }
  return activated
}

/** Narrows an arbitrary tool output to a JSON value (non-JSON reads as null). */
export function toJsonValue(value: unknown): JsonValue {
  const parsed = JsonValueSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** Callbacks the condition-step body needs from the engine. */
export interface ConditionStepHooks {
  fail: (exec: Execution, step: CompiledStep, error: { code: string; message: string }) => void
  complete: (exec: Execution, step: CompiledStep, output: JsonValue) => Promise<void>
}

/**
 * The condition-step body (S-10 §条件真值表, card R2.8b; extracted from the
 * engine for the 500-line gate): renders both sides against the run context,
 * evaluates the truth table and completes with `{branch:"then"/"else"}`. A
 * render failure (TEMPLATE_SYNTAX/TEMPLATE_UNRESOLVED) fails the step.
 */
export async function runConditionStep(
  exec: Execution,
  step: CompiledStep,
  hooks: ConditionStepHooks,
): Promise<void> {
  const expr = step.expr
  if (expr === undefined) {
    hooks.fail(exec, step, { code: 'BAD_EXPR', message: `condition "${step.stepId}" has no expression` })
    return
  }
  const context = templateContextOf(exec)
  const left = renderTemplate(expr.left, context)
  if (!left.ok) {
    hooks.fail(exec, step, { code: left.code, message: `step "${step.stepId}": ${left.message}` })
    return
  }
  let right: JsonValue | undefined
  if (expr.right !== undefined) {
    const resolvedRight = renderTemplate(expr.right, context)
    if (!resolvedRight.ok) {
      hooks.fail(exec, step, { code: resolvedRight.code, message: `step "${step.stepId}": ${resolvedRight.message}` })
      return
    }
    right = resolvedRight.value
  }
  const branch = evaluateCondition({ left: left.value, op: expr.op, right }) ? 'then' : 'else'
  await hooks.complete(exec, step, { branch })
}

/**
 * Cancel path with no live execution (crashed process before recovery):
 * folds the log, marks every unsettled step skipped and closes the run
 * `cancelled` — frames appended directly through the store.
 */
export async function finalizeCancelledOffline(
  store: WorkflowRunStore,
  record: WorkflowRunRecord,
  nowIso: () => string,
): Promise<void> {
  const baseOf = (): { ts: string; sessionId: string; turnId: null } => ({
    ts: nowIso(),
    sessionId: record.id,
    turnId: null,
  })
  const fold = await store.fold(record.id)
  if (fold === null) return
  for (const step of record.plan.steps) {
    const state = fold.steps.get(step.stepId)
    if (state?.status === 'completed' || state?.status === 'failed') continue
    await store.appendFrame(record.id, stepUpdatedFrame(baseOf(), record.id, step.stepId, 'skipped'))
  }
  await store.appendFrame(record.id, runUpdatedFrame(baseOf(), record.id, 'cancelled'))
}

/**
 * The terminal-transition seam (S-10 §状态机/§失败策略): what the closing
 * transitions need from the engine — the record store and its frame plumbing.
 */
export interface RunTransitionSeam {
  store: WorkflowRunStore
  emit: (exec: Execution, frame: SessionEventInput) => Promise<void>
  base: (exec: Execution) => FrameBase
}

/** Marks every non-terminal step skipped (S-10 级联跳过/收尾规则). */
export async function sweepPendingSteps(seam: RunTransitionSeam, exec: Execution): Promise<void> {
  for (const step of exec.record.plan.steps) {
    const state = exec.states.get(step.stepId)
    if (state === 'completed' || state === 'failed' || state === 'skipped') continue
    exec.states.set(step.stepId, 'skipped')
    await seam.emit(exec, stepUpdatedFrame(seam.base(exec), exec.record.id, step.stepId, 'skipped'))
  }
}

/**
 * Terminal transition on success or stop-failure (S-10 状态机 + §失败策略
 * stop): sweeps the pending steps, records `STEP_FAILED` when a `stop` failure
 * halted the run and closes it `failed`/`completed`. The engine drops the
 * execution from its live map afterwards.
 */
export async function finishRun(seam: RunTransitionSeam, exec: Execution): Promise<void> {
  await sweepPendingSteps(seam, exec)
  exec.readState.clear() // R21: the map dies with the run (runs are isolated).
  if (exec.stopped !== null) {
    exec.record.error = {
      code: 'STEP_FAILED',
      message: `step ${exec.stopped.stepId}: ${exec.stopped.message}`,
    }
    await seam.store.save(exec.record)
    await seam.emit(exec, runUpdatedFrame(seam.base(exec), exec.record.id, 'failed'))
  } else {
    await seam.emit(exec, runUpdatedFrame(seam.base(exec), exec.record.id, 'completed'))
  }
}

/** Terminal transition on cancel (S-10 状态机): sweep, drop the read map, close `cancelled`. */
export async function finalizeCancelledRun(seam: RunTransitionSeam, exec: Execution): Promise<void> {
  await sweepPendingSteps(seam, exec)
  exec.readState.clear() // R21: cancelled runs drop their map too.
  await seam.emit(exec, runUpdatedFrame(seam.base(exec), exec.record.id, 'cancelled'))
}
