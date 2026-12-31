import type { ArtifactPort, Clock, Effect, Event, EventType, JsonValue, Logger, SessionMode, SnapshotStore, ToolResultPart } from '@infinia/v2-protocol'

import type { HookEventOutcome, HooksRuntime, ToolHookContext } from '../hooks/index.js'
import { applyPreToolUseOutcome, hasMatchingHooks, recordPostFailure, runPostToolUseHook, runPreToolUseHook } from '../hooks/index.js'
import type { ApprovalPolicy, NegotiateCall, Sandbox, UserRule } from '../permission/index.js'
import type { PermissionBrokerService } from '../permission/index.js'
import type { QuestionBrokerService } from '../questions/index.js'
import { toToolResultPart, trimSummary, trimToolOutput } from './result.js'
import { persistOverBudget, resultBudgetOf } from './internal/artifact.js'
import { armCallRace, elapsed } from './internal/call-race.js'
import { completedMetaOf } from './internal/completed-meta.js'
import { brokerDenialSuffix, decidePermission, permissionDeniedMessage, PLAN_MODE_DENIED_MESSAGE, planDenialOf, TOOL_ERROR_CODES, validateToolInput } from './internal/execute-steps.js'
import { outsideProbeTargets, resolvesOutsideRoot, widenedOutside } from './internal/path-scope.js'
import type { ReadFileStateMap } from './internal/read-state.js'
import type { ToolRegistry } from './registry.js'
import { trimPortsFor } from './sandbox-ports.js'
import { baselineBeforeExecution, fileChangedFrameFor, lineCountsOf } from './snapshots.js'
import type { BaselineOutcome } from './snapshots.js'
import { workspaceChangesAfter } from './workspace-snapshot.js'
import type { ToolContext, ToolQuestionBroker, ToolResult } from './types.js'

/**
 * Tool runner (plan §3.5/§3.6, spec S-02 §状态机/R4–R13, card R1.7). Walks one
 * model tool call through the fixed pipeline: registry lookup → argument JSON
 * parse → schema validation → PreToolUse hooks (card C16) → `tool.call.created`
 * → permission decision (S-03 R23 plan gate) → (ask: broker negotiation) →
 * `tool.call.running` → execution → trimming → terminal frames (post hooks:
 * card C16). The core never publishes: every frame it or the broker produced
 * is returned to the caller in emission order (appended to the log, R1.5/R1.6).
 */
/** R11: grace before a hung tool is closed out as CANCELLED, per runner only. */
export const CANCEL_GRACE_MS = 5000

/** Error codes + the C26-shared decision helpers (S-02/S-03) from `internal/execute-steps.ts`; no logic here. */
export { TOOL_ERROR_CODES, decidePermission, validateToolInput } from './internal/execute-steps.js'

/** Session-level context of the call site (the turn loop, R1.4). */
export interface ToolRunBase {
  sessionId: string
  turnId: string
  workspaceRoot: string
  grantedPaths: readonly string[]
  /** Turn cancellation signal; also handed to the broker and the tool. */
  signal: AbortSignal
  log: Logger
}

/** One model tool call: id, registry name, and the assembled argument text. */
export interface ToolCallRequest {
  callId: string
  tool: string
  /** Complete argument JSON text (assembled from tool_call deltas). */
  argumentsText: string
}

/** Everything the runner needs from the composition root / turn loop. */
export interface ToolRunnerDeps {
  registry: ToolRegistry
  broker: PermissionBrokerService
  clock: Clock
  /** Supplies each frame's `seq` from the session log counter. */
  nextSeq: () => number
  sandbox: Sandbox
  policy: ApprovalPolicy
  rules: readonly UserRule[]
  /** Session mode (S-03 R23): `'plan'` denies write/execute before R1; absent → default. */
  mode?: SessionMode
  /** R26〔2026-12-30 补 · 安全审查〕: unattended turn (specs/turn R42 补) — non-read allows raise to ask. */
  unattended?: boolean
  /**
   * The unpruned port set; the runner prunes it to `sandbox` (plan §3.5) on
   * every call, so a session sandbox change takes effect on the next tool.
   */
  ports: ToolContext['ports']
  /**
   * Called synchronously as each frame is produced (created, the broker's
   * approval frames, running, terminal) so a caller can publish live while
   * the call is in flight. The returned event list always carries everything,
   * in emission order — never publish from both channels.
   */
  emit?: (event: Event) => void
  /** Grace period before a hung tool is closed out as CANCELLED (R11). */
  cancelGraceMs?: number
  /**
   * Session snapshot store (S-15 R32, card 工作区快照). When wired, every
   * write-effect call has its declared targets baselined before execution and
   * one `file.changed` frame per changed target follows the completed frame.
   * Absent → no snapshots and no frames (revert then refuses with
   * `UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT`).
   */
  snapshots?: SnapshotStore
  /** Session question broker (builtin.md §ask-user 〔2026-12-03 补〕); absent → ask-user reports QUESTION_UNAVAILABLE. */
  questions?: QuestionBrokerService
  /**
   * The session runtime's read-file state (builtin.md 〔2026-12-04 补〕,
   * card C9): one map per session, created at the wiring site, handed to
   * every call's context so read-file records and edit-file/write-file run
   * the stale-edit guard. Absent → the guard is off.
   */
  readState?: ReadFileStateMap
  /**
   * Artifact persistence (SPEC.md R22〔2026-12-04 补〕, card 大结果落盘):
   * when wired, a completed result whose model-facing text exceeds the
   * tool's `resultBudgetBytes` is saved through it and the model sees the
   * `<persisted-output>` placeholder instead of a trimmed middle. Absent (or
   * on any save failure) → today's trimming, and the tool never fails
   * because of this layer.
   */
  artifacts?: ArtifactPort
  /** Hook runtime (specs/hooks/SPEC.md, card C16); absent → hook steps skipped (R11). */
  hooks?: HooksRuntime
  /**
   * Context policy budget (specs/context R12/R25〔2026-12-13 补〕): the
   * settings' `truncateThreshold` as the budget of tools that declare no
   * `resultBudgetBytes` of their own; read live per call so a settings
   * change applies to the next tool. Absent → the default budget.
   */
  resultBudgetBytes?: number
}

/** What `runToolCall` hands back: result, frames (in order), backfill part. */
export interface ToolRunOutcome {
  /** ok:true output equals the completed event's (trimmed) output (R10). */
  result: ToolResult
  /** Produced frames in emission order, `seq`/`ts` already assigned. */
  events: Event[]
  /** Ready-made tool message content for the next request (S-05 R13). */
  toolResult: ToolResultPart
  /** Set for `allow-always`; the caller persists it via `appendRule` (R6). */
  rule?: UserRule
}

type EventOf<T extends EventType> = Extract<Event, { type: T }>
type PayloadOf<T extends EventType> = EventOf<T>['payload']

/**
 * Runs one tool call through the S-02 pipeline. Sequential by contract (a
 * turn's calls run one at a time); never throws — every failure becomes a
 * `tool.call.failed` frame plus a structured result.
 */
export async function runToolCall(
  request: ToolCallRequest,
  base: ToolRunBase,
  deps: ToolRunnerDeps,
): Promise<ToolRunOutcome> {
  const { callId, tool: toolName } = request
  const events: Event[] = []
  // Declared up top: `finish` reads it on every path (no TDZ on early returns).
  let rule: UserRule | undefined
  const publish = (event: Event): void => {
    events.push(event)
    deps.emit?.(event)
  }
  // The `file.changed` publisher (R32 +〔2026-12-03 补〕): `turnId` always null (S-04 R5).
  const publishFileChange = (payload: { path: string; kind: 'added' | 'modified' | 'removed'; additions: number; deletions: number }): void => {
    publish({ seq: deps.nextSeq(), ts: new Date(deps.clock.now()).toISOString(), sessionId: base.sessionId, turnId: null, type: 'file.changed', payload } as Extract<Event, { type: 'file.changed' }>)
  }
  // The generic-to-union correlation is not expressible; the payload is typed.
  const frame = <T extends EventType>(type: T, payload: PayloadOf<T>): EventOf<T> =>
    ({
      seq: deps.nextSeq(),
      ts: new Date(deps.clock.now()).toISOString(),
      sessionId: base.sessionId,
      turnId: base.turnId,
      type,
      payload,
    }) as EventOf<T>

  function finish(resultOfRun: ToolResult, allEvents: Event[]): ToolRunOutcome {
    const outcome: ToolRunOutcome = {
      result: resultOfRun,
      events: allEvents,
      toolResult: toToolResultPart(callId, resultOfRun),
    }
    if (rule !== undefined) outcome.rule = rule
    return outcome
  }

  /** Publishes the one `tool.call.failed` frame every failure path emits. */
  function publishFailed(effectOfCall: Effect, targetOfCall: string, durationMs: number, error: ToolError): void {
    publish(frame('tool.call.failed', { callId, tool: toolName, effect: effectOfCall, target: targetOfCall, durationMs, error }))
  }

  /** A single failed frame with durationMs 0 (lookup/parse/validation failures). */
  function failedOnly(effectOfCall: Effect, targetOfCall: string, error: ToolError): ToolRunOutcome {
    publishFailed(effectOfCall, targetOfCall, 0, error)
    return finish({ ok: false, error }, events)
  }

  /** E5/E6: `tool.call.failed` (PERMISSION_DENIED); the plan gate preempts the message. */
  function denied(capability: { effect: Effect; scope: 'workspace' | 'outside' | 'system' }, suffix: string, planGate = false): ToolRunOutcome {
    const error: ToolError = {
      code: TOOL_ERROR_CODES.permissionDenied,
      message: planGate ? PLAN_MODE_DENIED_MESSAGE : permissionDeniedMessage(toolName, capability, deps.sandbox, suffix),
    }
    publishFailed(effect, target, 0, error)
    return finish({ ok: false, error }, events)
  }

  /** E10/R11: cancel mid-flight ends the call CANCELLED; the output is dropped. */
  function cancelledOut(startedAtOfCall: number, endedAt: number): ToolRunOutcome {
    const error: ToolError = {
      code: TOOL_ERROR_CODES.cancelled,
      message: `tool "${toolName}" was cancelled`,
    }
    publishFailed(effect, target, elapsed(startedAtOfCall, endedAt), error)
    return finish({ ok: false, error }, events)
  }

  // --- R7: registry lookup (first — the schema belongs to the tool).
  const tool = deps.registry.get(toolName)
  if (tool === undefined) {
    // The frame payload requires an `effect`; an unknown tool has none, so the
    // benign placeholder `read` is used (spec/protocol gap, reported).
    return failedOnly('read', toolName, {
      code: TOOL_ERROR_CODES.toolNotFound,
      message: `no tool named "${toolName}" is registered`,
    })
  }
  // --- R4 step 1: input normalization + strict schema parse, before any
  // other frame (SPEC.md R17–R19; see internal/execute-steps.ts).
  const validated = validateToolInput(tool, request.argumentsText)
  if (!validated.ok) {
    return failedOnly(tool.capability.effect, toolName, validated.error)
  }
  let input: unknown = validated.input
  let capability = validated.capability
  let effect: Effect = capability.effect

  // --- specs/hooks/SPEC.md R5–R7 (card C16): PreToolUse after validation,
  // before created + permission. No match → no await (R11); deny fails the call (E6).
  const hooks = deps.hooks
  const hookCtx = (): ToolHookContext => ({ sessionId: base.sessionId, turnId: base.turnId, cwd: base.workspaceRoot, signal: base.signal, log: base.log })
  let hookDecision: HookEventOutcome | undefined
  if (hooks !== undefined && hasMatchingHooks(hooks, 'PreToolUse', toolName)) hookDecision = await runPreToolUseHook(hooks, hookCtx(), toolName, input)
  const applied = applyPreToolUseOutcome(tool, input, capability, hookDecision)
  if (applied.kind === 'deny') {
    const deniedTarget = tool.target?.(input) ?? toolName
    publish(frame('tool.call.created', { callId, tool: toolName, effect, target: deniedTarget, input }))
    publishFailed(effect, deniedTarget, 0, applied.error)
    return finish({ ok: false, error: applied.error }, events)
  }
  if (applied.kind === 'invalid') return failedOnly(tool.capability.effect, toolName, applied.error)
  input = applied.input
  capability = applied.capability
  effect = capability.effect

  // --- specs/projects R4/E6 (card P2): the workspace/outside judgement uses
  // the SESSION's own root — an out-of-root file target is judged `outside`
  // and, once allowed, executes at the approved location through the call's
  // granted roots (see internal/path-scope.ts). The probe only runs for
  // path-bearing file tools, so every other tool keeps the R16/R11
  // synchronous fast path.
  let grantedRoots: readonly string[] = []
  const probeRaws = outsideProbeTargets({ toolName, input, capability, root: base.workspaceRoot })
  if (probeRaws !== null && (await resolvesOutsideRoot({ fs: deps.ports.fs, root: base.workspaceRoot, raws: probeRaws }))) {
    ;({ capability, grantedRoots } = widenedOutside(capability, base.workspaceRoot, probeRaws))
  }

  // --- created: validation passed (S-02 状态机 row 1). R9 target with name fallback.
  const target = tool.target?.(input) ?? toolName
  publish(frame('tool.call.created', { callId, tool: toolName, effect, target, input }))

  // --- R4 steps 2/3: synchronous decision composed with the PreToolUse one
  // (specs/hooks/SPEC.md R6, E7–E9): hook ask forces the negotiation where
  // the table allows; hook allow auto-allows a table/rules ask; deny wins.
  const verdict = decidePermission({
    tool: toolName,
    capability,
    key: target,
    sandbox: deps.sandbox,
    policy: deps.policy,
    rules: deps.rules,
    ...(deps.mode === undefined ? {} : { mode: deps.mode }),
    // R26〔2026-12-30 补 · 安全审查〕: unattended turns tighten non-read allows to ask.
    ...(deps.unattended === undefined ? {} : { unattended: deps.unattended }),
    ...(tool.decisionKey === undefined ? {} : { decisionKey: tool.decisionKey }),
  })

  if (verdict === 'deny') {
    // S-03 R23: the plan tightening preempts the generic sandbox message.
    return denied(capability, '', planDenialOf({ tool: toolName, capability, mode: deps.mode }))
  }
  if ((verdict === 'ask' && hookDecision?.decision !== 'allow') || (verdict === 'allow' && hookDecision?.decision === 'ask')) {
    const negotiateCall: NegotiateCall = {
      callId,
      tool: toolName,
      capability,
      key: target,
      sandbox: deps.sandbox,
      // C28 R15: the validated input rides the PermissionRequest hook's stdin.
      input: input as Record<string, JsonValue>,
    }
    // S-26 R4: a declared approvalLine replaces the target as the command
    // shown on the approval card; the key above stays the decision input.
    if (effect === 'execute') negotiateCall.command = tool.approvalLine?.(input) ?? target
    const negotiation = await deps.broker.negotiate(negotiateCall, {
      sessionId: base.sessionId,
      turnId: base.turnId,
      workspaceRoot: base.workspaceRoot,
      nextSeq: deps.nextSeq,
      signal: base.signal,
      emit: (event) => publish(event),
    })
    // The broker's frames are already collected (and forwarded live) via emit.
    if (negotiation.resolution.decision === 'deny') {
      return denied(capability, negotiation.denySuffix ?? brokerDenialSuffix(negotiation.resolution.by))
    }
    rule = negotiation.rule
  }

  // --- S-15 R32 (+〔2026-12-03 补〕): baseline declared write targets and
  // scan the workspace before execute/workspace calls (see snapshots.ts; the
  // hook uses the same sandbox-pruned ports, plan §3.5). Fail-closed; without
  // a snapshot store the step is skipped WITHOUT awaiting, keeping the
  // pipeline synchronous up to the tool's first suspension.
  const sandboxPorts = trimPortsFor(deps.ports, deps.sandbox)
  const baseline: BaselineOutcome = deps.snapshots === undefined
    ? { ok: true, state: { snapshotted: undefined, scanned: undefined } }
    : await baselineBeforeExecution({
      tool,
      input,
      effect,
      scope: capability.scope,
      sandbox: deps.sandbox,
      sessionId: base.sessionId,
      callId,
      workspaceRoot: base.workspaceRoot,
      ports: sandboxPorts,
      snapshots: deps.snapshots,
    })
  if (!baseline.ok) return failedOnly(effect, target, baseline.error)

  // --- running, then execution under cancellation watch (R11).
  const startedAt = deps.clock.now()
  publish(frame('tool.call.running', { callId, tool: toolName, effect, target }))

  const questionBroker = deps.questions
  const questions: ToolQuestionBroker | undefined = questionBroker === undefined ? undefined : {
    ask: (spec) =>
      questionBroker.ask(spec, {
        sessionId: base.sessionId,
        turnId: base.turnId,
        nextSeq: deps.nextSeq,
        emit: publish,
        signal: base.signal,
      }),
  }

  // R11: an already-cancelled turn never reaches the tool — close out now.
  if (base.signal.aborted) {
    return cancelledOut(startedAt, deps.clock.now())
  }

  // R23〔2026-12-04 补〕: race mechanics (merged signal, cancel grace,
  // per-call timeout) live in `internal/call-race.ts`; the runner maps the
  // raced outcome onto its frames.
  const graceMs = deps.cancelGraceMs ?? CANCEL_GRACE_MS
  const race = armCallRace({
    baseSignal: base.signal,
    timeoutMs: tool.timeoutMs,
    cancelGraceMs: graceMs,
    clock: deps.clock,
    start: (signal) => {
      const ctx: ToolContext = {
        sessionId: base.sessionId,
        turnId: base.turnId,
        callId,
        workspaceRoot: base.workspaceRoot,
        // specs/projects R4/E6 (card P2): an approved outside target adds its
        // parent directory as a granted root for exactly this call.
        grantedPaths: [...base.grantedPaths, ...grantedRoots],
        signal,
        log: base.log.child({ callId }),
        // Pruned to the sandbox resolved for *this* call (plan §3.5): the
        // deps' sandbox is re-read per call by the live session wiring, so a
        // sandbox change takes effect on the next tool call in the session.
        ports: sandboxPorts,
        // specs/workflow R29〔2026-12-29 补 · 安全审查〕: that level rides the context too.
        sandboxLevel: deps.sandbox,
        ...(questions !== undefined ? { questions } : {}),
        ...(deps.readState !== undefined ? { readState: deps.readState } : {}),
      }
      type Settled = { kind: 'settled'; result: ToolResult } | { kind: 'crashed'; error: unknown }
      return tool.execute(input, ctx).then(
        (result): Settled => ({ kind: 'settled', result }),
        (error: unknown): Settled => ({ kind: 'crashed', error }),
      )
    },
  })

  const raced = await race.wait()
  race.cleanup()

  // R23: the declared timeout elapsed first — TOOL_TIMEOUT, result discarded,
  // turn continues (the tool may still settle later; its outcome is ignored).
  if (raced.kind === 'timed-out') {
    const error: ToolError = {
      code: TOOL_ERROR_CODES.toolTimeout,
      message: `tool "${toolName}" exceeded its ${String(tool.timeoutMs)} ms timeout`,
    }
    publishFailed(effect, target, elapsed(startedAt, deps.clock.now()), error)
    await recordPostFailure(hooks, hookCtx, toolName, input, error)
    return finish({ ok: false, error }, events)
  }

  // R11/E10: once the turn signal fired, the call ends CANCELLED and the
  // tool's result is discarded.
  if (raced.kind === 'cancelled' || base.signal.aborted) {
    return cancelledOut(startedAt, deps.clock.now())
  }

  // --- R12: uncaught exception → TOOL_CRASHED (message carries class + info).
  if (raced.kind === 'crashed') {
    const message =
      raced.error instanceof Error ? `${raced.error.name}: ${raced.error.message}` : String(raced.error)
    const error: ToolError = { code: TOOL_ERROR_CODES.toolCrashed, message }
    publishFailed(effect, target, elapsed(startedAt, deps.clock.now()), error)
    await recordPostFailure(hooks, hookCtx, toolName, input, error)
    return finish({ ok: false, error }, events)
  }

  // --- tool-reported error (E11): passes through verbatim, with durationMs.
  if (!raced.result.ok) {
    publishFailed(effect, target, elapsed(startedAt, deps.clock.now()), raced.result.error)
    await recordPostFailure(hooks, hookCtx, toolName, input, raced.result.error)
    return finish(raced.result, events)
  }

  // --- completed: trim (R10/S-05 R12/R13), artifact persistence
  // (R22〔2026-12-04 补〕), summary cap (R9), backfill (R10). Persistence
  // compares the RAW model-facing text against the tool's budget; the
  // placeholder replaces the output in BOTH the event and the backfill (R10).
  const budget = resultBudgetOf(tool, deps.resultBudgetBytes)
  const persisted = await persistOverBudget({
    artifacts: deps.artifacts,
    sessionId: base.sessionId,
    turnId: base.turnId,
    callId,
    toolName,
    output: raced.result.output,
    budget,
  })
  let output = trimToolOutput(raced.result.output, budget)
  let summary = trimSummary(tool.summarize?.(output) ?? toolName)
  if (persisted !== undefined) {
    output = persisted
    summary = trimSummary(`${summary} (full output saved)`)
  }
  // S-07 R23 (S-02 输出约定〔2026-12-10〕): the tool's `meta` rides the frame
  // verbatim (≤ 16 KiB serialized) and never reaches the model backfill.
  const completedMeta = completedMetaOf(raced.result)
  publish(
    frame('tool.call.completed', {
      callId,
      tool: toolName,
      effect,
      target,
      durationMs: elapsed(startedAt, deps.clock.now()),
      summary,
      output,
      ...(completedMeta !== undefined ? { meta: completedMeta } : {}),
    }),
  )

  // --- specs/hooks/SPEC.md R5/R8 (card C16): PostToolUse is record-only (E12).
  if (hooks !== undefined && hasMatchingHooks(hooks, 'PostToolUse', toolName)) await runPostToolUseHook(hooks, hookCtx(), toolName, input, output)

  // --- S-15 R32: one file.changed per changed write target, after the
  // completed frame (S-04 R5: turnId null); none without line changes.
  const { snapshotted, scanned } = baseline.state
  if (snapshotted !== undefined) {
    const firstTarget = snapshotted[0]
    if (firstTarget !== undefined) {
      const counts = lineCountsOf(raced.result.output, snapshotted.length)
      const change = fileChangedFrameFor(firstTarget, counts.additions, counts.deletions)
      if (change !== null) publishFileChange(change)
    }
  }

  // --- S-15 R32〔2026-12-03 补〕: one file.changed per changed workspace file.
  if (scanned !== undefined && scanned.ok) {
    for (const change of await workspaceChangesAfter(scanned.scan, sandboxPorts.fs, base.workspaceRoot)) {
      publishFileChange({ path: change.path, kind: change.kind, additions: change.additions, deletions: change.deletions })
    }
  }
  return finish({ ok: true, output }, events)
}

// The R1.4 seam adapter lives in `call-adapter.ts` (500-line rule); the
// public names stay importable from here — never a copy.
export { createToolCallRunner } from './call-adapter.js'
export type { ToolCallRunnerOptions } from './call-adapter.js'

/** `{code,message}` shape of `tool.call.failed` payloads and `ToolResult`. */
interface ToolError {
  code: string
  message: string
}
