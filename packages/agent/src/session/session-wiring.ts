/// <reference types="node" />

import type { ArtifactPort, BackgroundExecPort, ChatCompatRule, ChatPort, ChatTool, Clock, Event, Logger, ReasoningEffort, SessionMode, SessionStatus, SnapshotStore, StorePort, TaskOutputReader } from '@infinia/v2-protocol'

import { contextOf, type ModelCatalog } from '../context/index.js'
import type { RecoveryContextState } from '../context/recovery.js'
import { policyBudgetOption, type ContextPolicyOptions } from './context-policy.js'
import { createToolCallRunner } from '../tools/index.js'
import type { ToolContext, ToolRegistry } from '../tools/index.js'
import { createReadFileStateMap } from '../tools/internal/read-state.js'
import type { ApprovalPolicy, PermissionBrokerService, Sandbox, UserRule } from '../permission/index.js'
import type { ProjectRulesSource } from '../permission/rules.js'
import { projectRulePersister, projectRulesReader } from './project-rules.js'
export { resolveRules } from './project-rules.js'
import type { QuestionBrokerService } from '../questions/index.js'
import type { HooksRuntime } from '../hooks/index.js'
import type { TurnFrame } from '../turn/frames.js'
import type { AttachmentLoader } from '../turn/input-expansion.js'
import type { TurnMachine } from '../turn/machine.js'
import type { ResolvedModel } from '../turn/index.js'
import type { ToolCallRunner } from '../turn/tool-runner.js'
import type { TurnOutcome } from '../turn/types.js'

import type { ApprovalRouter } from './approval-router.js'
import type { BudgetGate } from './budget-gate.js'
import type { SessionError } from './errors.js'
import type { McpSessionCallbackSeam } from './mcp-seam.js'
import { createParallelJudge } from './parallel-judge.js'
import type { SessionLogService } from './service.js'
import type { QueuedTurn, SessionState } from './state.js'

export type { McpSessionCallbackSeam } from './mcp-seam.js'

/**
 * Shared contracts and wiring helpers of the session orchestrator (S-01/S-04,
 * card R1.6): the service options, the per-session runtime record, session
 * patches, id seeding for restored logs, and the tool-runner assembly that
 * bridges the machine's turn signal onto the R1.7 runner seam. The seam type
 * is the same declaration `tools/runner.ts` imports — never a copy.
 */

/** Allowed `session.updated` patch fields (S-04 状态机; S-15 Session). */
export interface SessionPatch {
  title?: string
  pinned?: boolean
  archived?: boolean
  model?: string | null
  sandbox?: Sandbox
  /** R23〔2026-12-04 补〕: effort for the session's model requests; `null` = default. */
  reasoningEffort?: ReasoningEffort | null
  /** R25〔2026-12-04 补〕: interaction mode (`default`/`plan`); plan tightens (S-03 R23). */
  mode?: SessionMode
  approvalPolicy?: ApprovalPolicy
}

/**
 * R40〔2026-12-04 补〕: the session's resolved chat facts — the model
 * override's compat rules and default effort, resolved with the session's
 * own model leg. The composition root binds `ProviderService.resolveChat`;
 * `null` = unresolvable → requests carry neither field.
 */
export interface SessionChatFacts {
  compat: readonly ChatCompatRule[]
  reasoningEffort?: ReasoningEffort | undefined
}

/** What `startTurn` / `editAndResend` hand back (the 201 Turn shape at HTTP). */
export interface StartedTurn {
  turnId: string
  status: SessionStatus
  /** Settles with the outcome of the started turn itself. */
  done: Promise<TurnOutcome>
}

export interface SessionServiceOptions extends ContextPolicyOptions {
  /** R1.5 log service: append / load / replay / fork / rewind / clear / remove. */
  logs: SessionLogService
  /** The same store the log service wraps; `remove` drops the log with it (R21). */
  store: StorePort
  /** Model port every turn machine streams against (§3.8). */
  chat: ChatPort
  /**
   * Per-session port factory; takes precedence over `chat` (wiring card R11):
   * the composition root returns a forwarding port that resolves the provider
   * from **this session's** model, so `resolveChat` sees the session leg of
   * the R11 chain instead of a blanket `null`.
   */
  chatForSession?: ((sessionId: string) => ChatPort) | undefined
  /**
   * R40〔2026-12-04 补〕: resolved chat facts for the session's model (model
   * override's compat rules + default effort), resolved per request with the
   * session's own model; the composition root binds `ProviderService.
   * resolveChat`. Absent → requests carry no compat/effort beyond the session.
   */
  resolveChatFacts?: ((sessionModel: string | null) => Promise<SessionChatFacts | null> | SessionChatFacts | null) | undefined
  /**
   * Synchronous read of the settings default model (`chat.defaultModelId`,
   * S-15 R11 leg 2) for the turn precheck, which must throw synchronously.
   * The composition root keeps the value fresh; absent → no default.
   */
  defaultModelId?: (() => string | null) | undefined
  /**
   * Synchronous read of the settings default sandbox (`chat.defaultSandbox`,
   * S-14) backing the permission decision and the tool-port pruning; the
   * composition root keeps it fresh; absent/null → `read-only` fallback.
   */
  defaultSandbox?: (() => Sandbox | null) | undefined
  clock: Clock
  /** Called once per appended frame, in `seq` order, after the write lands. */
  publish: (event: Event) => void
  /** New session ids for `createSession`; defaults to a random `s_` id. */
  generateId?: () => string
  logger?: Logger | undefined
  /** Model limits for `resolveModel` (R3/R6) and the compaction checkpoint (S-05). */
  catalog?: ModelCatalog | undefined
  /**
   * Attachment/mention resolver of every turn machine (S-01 R24/R25),
   * implemented by the composition root; absent → plain-text expansion.
   */
  attachmentLoader?: AttachmentLoader | undefined
  /** Per-file cap for the loader (S-01 R24/R25; default 16_384 bytes). */
  mentionMaxBytes?: number | undefined
  /** Directory snapshot for request assembly (R4c); static or per session. */
  tools?: readonly ChatTool[] | ((sessionId: string) => readonly ChatTool[]) | undefined
  /**
   * System prompt source consulted on every request assembly (宿主接线卡,
   * S-08 R6 skills + S-09 R7 memory injection). The composition root layers
   * base prompt + skills + the SESSION's memories over it, so it receives the
   * session id. Absent → requests carry no system message.
   */
  systemPrompt?: ((sessionId: string) => string | null | Promise<string | null>) | undefined
  /** S-01 R34 / S-05 R21 (宿主接线收尾): forwarded to every turn machine verbatim. */
  recoveryContext?: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  /** User permission rules of the synchronous decision (S-03); static or per session. */
  rules?: readonly UserRule[] | ((sessionId: string) => readonly UserRule[]) | undefined
  /** S-03 R7/R12: project rules of each session's own root (see `project-rules.ts`). */
  projectRules?: ProjectRulesSource | undefined
  /** Bound workspace root handed to tools and the broker (S-02/S-03). The
   * host-level binding; the per-session resolution (specs/projects R4, card
   * P2) rides `resolveWorkspaceRoot` and falls back to this value. */
  workspaceRoot?: string | null | undefined
  /**
   * specs/projects R4 (card P2): the per-session workspace-root resolver — the
   * owning project's directory, else the host binding; consulted once per
   * runtime registration, a failure or unknown session falls back to
   * `workspaceRoot`. Absent → every session sits on `workspaceRoot`.
   */
  resolveWorkspaceRoot?: ((sessionId: string) => Promise<string | null>) | undefined
  /** Approval deadline override (S-03 R16); default is the broker service's. */
  approvalTimeoutMs?: number | undefined
  /**
   * Question deadline override (builtin.md §ask-user 〔2026-12-03 补〕, default
   * 30 minutes); wired into each session's question broker.
   */
  questionTimeoutMs?: number | undefined
  /**
   * R20 宿主接线 (specs/workflow R20〔2026-12-13 补〕, RULES R22): the message
   * entries' budget gate — consulted before startTurn/steer/queue/
   * editAndResend accept a message, same policy and usage source as the run
   * gate (the composition root injects `createBudgetCheck`). Absent → no gate.
   */
  checkBudget?: BudgetGate | undefined
  /** Turn ceilings, overridable for tests and policy (S-01 R9/R10). */
  maxToolRounds?: number | undefined
  wallClockLimitMs?: number | undefined
  /** Registry for the real tool pipeline (R1.7); requires `ports`. */
  registry?: ToolRegistry | undefined
  /**
   * The unpruned port set. The runner prunes it to the session's current
   * sandbox on every tool call (plan §3.5) — never fixed at construction.
   */
  ports?: ToolContext['ports'] | undefined
  /**
   * Session snapshot store (S-15 R32, card 工作区快照): forwarded to the tool
   * runner so write-effect calls are baselined pre-execution and their
   * `file.changed` frames enter this session's log. Absent → no snapshots.
   */
  snapshots?: SnapshotStore | undefined
  /**
   * Artifact port (SPEC.md R22〔2026-12-04 补〕, card 大结果落盘): forwarded
   * to the tool runner so over-budget tool output is persisted instead of
   * lost to trimming. Absent → the runner keeps today's trim.
   */
  artifacts?: ArtifactPort | undefined
  /** Card C33〔2026-12-04 补〕: task registries + R42 wake; absent → TASK_UNAVAILABLE. */
  backgroundExec?: BackgroundExecPort | undefined
  taskOutputReader?: TaskOutputReader | undefined
  /** Hook runtime (specs/hooks/SPEC.md, card C16); absent → no hook steps (R11). */
  hooks?: HooksRuntime | undefined
  /** Ready-made runner (tests/fakes); takes precedence over `registry`. */
  runner?: ToolCallRunner | undefined
  /** Full custom wiring (composition root); takes precedence over everything. */
  createRunner?: ((wiring: SessionToolWiring) => ToolCallRunner) | undefined
  /**
   * MCP callback seam (S-07 R13–R16, card MCP 收尾): invoked once per session
   * runtime registration with the pieces an MCP `sampling/createMessage` /
   * `elicitation/create` negotiation needs — the session's broker, live model
   * / sandbox / workspace reads and the active-turn id and signal. The
   * composition root keeps them beside its per-server callback registry;
   * absent → MCP callbacks from this session stay unattributed.
   */
  onSessionRuntime?: ((seam: McpSessionCallbackSeam) => void) | undefined
}

/** What a custom `createRunner` receives per session. */
export interface SessionToolWiring {
  sessionId: string
  broker: PermissionBrokerService
  /** The session's question broker (ask-user seam, 〔2026-12-03 补〕). */
  questions: QuestionBrokerService
  clock: Clock
  logger: Logger
  sandbox: Sandbox
  policy: ApprovalPolicy
  rules: readonly UserRule[]
  /** R25〔2026-12-04 补〕: the session's folded interaction mode (`default` when unset). */
  mode?: SessionMode
  ports: ToolContext['ports'] | undefined
  /** The session's resolved root at wiring time (specs/projects R4, card P2);
   * the registry runner re-reads it live per call via the runner context. */
  workspaceRoot: string | null
  registry: ToolRegistry | undefined
  /** Snapshot store for the runner's write hook (S-15 R32); `undefined` = none. */
  snapshots: SnapshotStore | undefined
  /** Artifact port for the runner's R22 hook; `undefined` = trim as before. */
  artifacts: ArtifactPort | undefined
  /** Hook runtime for the runner's C16 steps; `undefined` = no hooks (R11). */
  hooks: HooksRuntime | undefined
}

/** One appended-but-unpublished item of a session's outbox. */
export type OutboxEntry = { kind: 'frame'; frame: TurnFrame } | { kind: 'event'; event: Event }

/** An outbox item plus the awaiter of its append+publish round trip. */
export interface OutboxJob {
  entry: OutboxEntry
  resolve: () => void
  reject: (error: unknown) => void
}

/** Frame/event fan-out handle the composition root injects (R1.6 pipeline). */
export type PublishEvent = (event: Event) => void

/**
 * Per-session orchestrator record: the folded state (kept current by
 * `foldEvent` on every append), one turn machine, one broker stack, and the
 * outbox that serializes append → publish (S-04 R2).
 */
export interface SessionRuntime {
  state: SessionState
  logger: Logger
  router: ApprovalRouter
  broker: PermissionBrokerService
  /** Pending-table broker behind `ask-user`; `answerQuestion` settles it. */
  questions: QuestionBrokerService
  outbox: OutboxJob[]
  draining: boolean
  /** First append failure; later turn starts refuse (R7). */
  error: SessionError | null
  /** Queue items restored from the log, still waiting to run (S-01 R15). */
  recoveredQueue: QueuedTurn[]
  /** The active turn's abort signal, bridged from the machine to the runner. */
  bridge: { signal: AbortSignal | null }
  /**
   * specs/projects R4 (card P2): this session's effective workspace root —
   * the owning project's directory, else the host binding. Resolved once at
   * registration (`projectId` is immutable, R3) and read live by the machine,
   * the runner and the MCP seam; `null` = unbound.
   */
  workspaceRoot: string | null
  /**
   * Assigned right after the runtime literal: the machine and runner closures
   * only dereference `runtime` once invoked, after construction completes.
   */
  machine: TurnMachine
  runner: ToolCallRunner
}

// The id seeding helper lives in `state.ts` beside the fold it reads (500-line rule).
export { idSeeds } from './state.js'

/** Context the runner assembly needs from the live session record. */
export interface RunnerContext {
  sessionId: string
  state: SessionState
  broker: PermissionBrokerService
  questions: QuestionBrokerService
  logger: Logger
  bridge: { signal: AbortSignal | null }
  activeTurnId(): string | null
  /** The session's live effective root (specs/projects R4, card P2). */
  workspaceRoot(): string | null
}

/**
 * The runner the machine talks to (S-01 R4c/R7, R1.7 `createToolCallRunner`).
 * The wrapper bridges the machine's per-turn abort signal onto the session
 * record, so the real adapter's `base()` can abort tools and the broker when
 * the turn is cancelled or hits its wall clock. Precedence: `createRunner`
 * (composition root) > `runner` (fakes) > registry adapter > a runner that
 * fails every call with `TOOL_NOT_FOUND` (no registry wired).
 */
export function createSessionRunner(options: SessionServiceOptions, context: RunnerContext): ToolCallRunner {
  const wiring: SessionToolWiring = {
    sessionId: context.sessionId,
    broker: context.broker,
    questions: context.questions,
    clock: options.clock,
    logger: context.logger,
    sandbox: effectiveSandbox(options, context.state),
    policy: context.state.approvalPolicy ?? 'on-request',
    rules: projectRulesReader(options, context)(),
    mode: context.state.mode ?? 'default',
    ports: options.ports,
    // specs/projects R4 (card P2): the session's own resolved root, not the
    // process-wide binding. Live reads go through `context.workspaceRoot()`.
    workspaceRoot: context.workspaceRoot(),
    registry: options.registry,
    snapshots: options.snapshots,
    artifacts: options.artifacts,
    hooks: options.hooks,
  }
  options.onSessionRuntime?.({
    sessionId: context.sessionId,
    broker: context.broker,
    workspaceRoot: () => context.workspaceRoot(),
    sandbox: () => effectiveSandbox(options, context.state),
    model: () => context.state.model,
    activeTurnId: () => context.activeTurnId(),
    turnSignal: () => context.bridge.signal,
  })
  const inner: ToolCallRunner =
    options.createRunner?.(wiring) ??
    options.runner ??
    (options.registry !== undefined && options.ports !== undefined
      ? registryRunner(options, context)
      : failingRunner)
  return {
    run: (call, runContext) => {
      context.bridge.signal = runContext.signal
      return inner.run(call, runContext)
    },
    // C26: forward the inner runner's R38 judgment (absent → the seam stays
    // optional and the scheduler keeps every call serial).
    ...(inner.judgeParallel === undefined ? {} : { judgeParallel: inner.judgeParallel }),
  }
}

/** Live-view adapter over the R1.7 pipeline; deps re-read the fold each call. */
function registryRunner(options: SessionServiceOptions, context: RunnerContext): ToolCallRunner {
  const registry = options.registry
  const ports = options.ports
  if (registry === undefined || ports === undefined) return failingRunner
  // One read-state map per session runtime (builtin.md 〔2026-12-04 补〕,
  // card C9): read-file records into it, edit-file/write-file run the
  // stale-edit guard against it. Deliberately in-memory only — a new session
  // runtime (restart, rewind) starts empty, so the model must re-read.
  const readState = createReadFileStateMap(() => options.clock.now())
  // C26 (specs/turn/SPEC.md「R38/R39 生产接线」(a)): the R38 judgment rides the
  // same seam as execution; sandbox/policy/rules re-read per call below.
  const judgeParallel = createParallelJudge({
    registry,
    hooks: options.hooks,
    sandbox: () => effectiveSandbox(options, context.state),
    policy: () => context.state.approvalPolicy ?? 'on-request',
    rules: projectRulesReader(options, context),
  })
  return {
    run: (call, runContext) => {
      const adapter = createToolCallRunner({
        deps: {
          registry,
          broker: context.broker,
          questions: context.questions,
          clock: options.clock,
          // The log assigns `seq` at append time; the runner's copy is dropped.
          nextSeq: () => 0,
          sandbox: effectiveSandbox(options, context.state),
          policy: context.state.approvalPolicy ?? 'on-request',
          rules: projectRulesReader(options, context)(),
          // S-03 R23: the mode is re-read per call, like sandbox/policy/rules.
          ...(context.state.mode === null ? {} : { mode: context.state.mode }),
          ports,
          readState,
          ...(options.snapshots === undefined ? {} : { snapshots: options.snapshots }),
          ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
          ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
          // specs/context R25〔2026-12-13 补〕: the policy's tool-output budget,
          // read live per call so a settings change applies to the next tool.
          ...policyBudgetOption(options),
        },
        ...(options.projectRules === undefined ? {} : { persistRule: projectRulePersister(options, context) }),
        base: () => ({
          sessionId: context.sessionId,
          turnId: context.activeTurnId() ?? '',
          // specs/projects R4 (card P2): the session's own root, re-read live
          // so every tool, broker and snapshot read lands in it.
          workspaceRoot: context.workspaceRoot() ?? '',
          grantedPaths: [],
          signal: context.bridge.signal ?? new AbortController().signal,
          log: context.logger,
        }),
      })
      return adapter.run(call, runContext)
    },
    judgeParallel,
  }
}

const failingRunner: ToolCallRunner = {
  run: async () => ({
    result: {
      ok: false,
      error: {
        code: 'TOOL_NOT_FOUND',
        message: 'no tool registry or runner is wired into this session service',
      },
    },
  }),
}

/**
 * The sandbox the decision table and the port pruning see (S-15 Session, S-14
 * default): the session's own `sandbox`, else the injected settings default
 * (`chat.defaultSandbox`), else `read-only`. Re-read on every tool call so a
 * PATCH (or a settings change) takes effect on the next call (plan §3.5).
 */
export function effectiveSandbox(options: SessionServiceOptions, state: Pick<SessionState, 'sandbox'>): Sandbox {
  if (state.sandbox !== null) return state.sandbox
  return options.defaultSandbox?.() ?? 'read-only'
}

/**
 * R11 effective model of one session: the session's own `model`, else the
 * injected settings default (`defaultModelId`); `null` when neither is set
 * (the caller turns that into `UNPROCESSABLE_NO_MODEL`). Deliberately sync —
 * the turn precheck must throw before returning a promise (S-01 R1/R3).
 */
export function effectiveModel(
  options: SessionServiceOptions,
  catalog: ModelCatalog,
  state: Pick<SessionState, 'model'>,
): ResolvedModel | null {
  const modelId = state.model ?? options.defaultModelId?.() ?? null
  if (modelId === null) return null
  const { contextWindow, maxOutput } = contextOf(modelId, catalog)
  return { modelId, contextWindow, maxOutput }
}

/** The runner-assembly view of a live session runtime (machine included). */
export function runnerContext(runtime: SessionRuntime): RunnerContext {
  return {
    sessionId: runtime.state.id,
    state: runtime.state,
    broker: runtime.broker,
    questions: runtime.questions,
    logger: runtime.logger,
    bridge: runtime.bridge,
    activeTurnId: () => runtime.machine.activeTurnId,
    workspaceRoot: () => runtime.workspaceRoot,
  }
}

/**
 * R32〔2026-12-04 补〕: the machine always receives a RESOLVER, never a frozen
 * snapshot — the machine re-resolves the list before every model request, so
 * tools registered during the session's lifetime (MCP projections) are offered
 * on the next round. The static-array option form reads live through the
 * closure; the function form re-reads per request.
 */
export function resolveTools(options: SessionServiceOptions, sessionId: string): () => readonly ChatTool[] {
  const configured = options.tools
  return typeof configured === 'function'
    ? () => configured(sessionId)
    : (): readonly ChatTool[] => configured ?? []
}

/** Resolves once the session's outbox has fully drained (turn settled). */
export async function flushed(runtime: SessionRuntime): Promise<void> {
  while (runtime.outbox.length > 0 || runtime.draining) {
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve)
    })
  }
}

/** Logger used when the composition root injects none. */
export const noopLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => noopLogger,
}

/** New session id (`s_` prefix, S-04 概念); same shape as the log service's. */
export function defaultSessionId(): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `s_${Date.now().toString(36)}${random}`
}
