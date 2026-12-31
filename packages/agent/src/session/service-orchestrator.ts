import type { ApprovalResolution, ChatPort, Clock, Event, Question, QuestionAnswer, StorePort, TurnInput } from '@infinia/v2-protocol'

import { contextOf, type ModelCatalog } from '../context/index.js'
import { PermissionBrokerService } from '../permission/index.js'
import { QuestionBrokerError, QuestionBrokerService, type QuestionBatchAnswerItem } from '../questions/index.js'
import { TurnError } from '../turn/errors.js'
import type { TurnFrame } from '../turn/frames.js'
import type { TurnMachine } from '../turn/machine.js'
import type { QueuedAcceptance, ResolvedModel } from '../turn/index.js'
import type { ToolCallRunner } from '../turn/tool-runner.js'
import type { TurnOutcome } from '../turn/types.js'

import { applyAutoTitle } from './auto-title.js'
import { ApprovalRouter, type ApprovalDecision } from './approval-router.js'
import { assertBudgetOpen } from './budget-gate.js'
import { SessionError } from './errors.js'
import { foldEvent } from './fold.js'
import { SessionOutbox } from './outbox.js'
import { appendCreationFrames } from './project-frame.js'
import { findStartedWithInput } from './history.js'
import { continueRecoveredQueue } from './recovered-queue.js'
import { buildTurnMachine, closeRuntime } from './machine-builder.js'
import type { MachineBuilderDeps } from './machine-builder.js'
import type { SessionState } from './state.js'
import { SessionLogService } from './service.js'
import { SessionOrchestrationError, sessionErrorFrom } from './orchestration-errors.js'
import { createSessionTaskHub } from './session-tasks.js'
import type { SessionTaskHub } from './session-tasks.js'
import {
  createSessionRunner,
  defaultSessionId,
  effectiveModel,
  flushed,
  idSeeds,
  noopLogger,
  resolveRules,
  runnerContext,
} from './session-wiring.js'
import type { OutboxEntry, PublishEvent, SessionCreateFields, SessionPatch, SessionRuntime, SessionServiceOptions, StartedTurn } from './session-wiring.js'
import { defaultPermissionContext, sessionPermissionContext } from './permission-context.js'
import type { SessionPermissionContext } from './permission-context.js'
import { answerSessionQuestion, answerSessionQuestionBatch } from './question-batch.js'
import { resolveSessionWorkspaceRoot } from './workspace-root.js'

/**
 * Session orchestration (S-01/S-04, card R1.6): one {@link TurnMachine} and
 * one permission-broker stack per session, and the single publish pipeline
 * both specs mandate — append first (assigning `seq`), then fold, then hand
 * to the injected `publish` callback (S-04 R2: 发布顺序 = 追加顺序 = `seq` 升序).
 * Lifecycle: `createSession` / `attach`+`recover` / `fork` / `update` /
 * `remove` / `clear`; entries `startTurn`, `steer`, `queue`, `cancelTurn`,
 * the R16 queue management, `resolveApproval`, `editAndResend`, the R42 batch answers.
 */
export class SessionService {
  private readonly options: SessionServiceOptions
  private readonly logs: SessionLogService
  private readonly store: StorePort
  private readonly chat: ChatPort
  private readonly clock: Clock
  private readonly publishEvent: PublishEvent
  private readonly outbox: SessionOutbox
  private readonly catalog: ModelCatalog
  private readonly runtimes = new Map<string, SessionRuntime>()
  private approvalSequence = 0 // one approval-id sequence for every session (see `register`)
  private readonly generateId: () => string
  /** Card C33〔2026-12-04 补〕: per-session task registries + R42 wake; `null`
   * when no background ports are wired (tools answer TASK_UNAVAILABLE). */
  private readonly tasks: SessionTaskHub | null

  constructor(options: SessionServiceOptions) {
    if (options.registry !== undefined && options.ports === undefined) {
      throw new Error('SessionService: options.ports is required when options.registry is set')
    }
    this.options = options
    this.logs = options.logs
    this.store = options.store
    this.chat = options.chat
    this.clock = options.clock
    this.publishEvent = options.publish
    this.outbox = new SessionOutbox(this.logs, options.publish)
    this.catalog = options.catalog ?? []
    this.generateId = options.generateId ?? defaultSessionId
    this.tasks = createSessionTaskHub(options, options.clock, options.logger ?? noopLogger, this.runtimes)
  }

  // --- lifecycle ---------------------------------------------------------------

  /** `POST /api/v1/sessions` (S-04 E1): the log starts with exactly one
   * `session.created` frame; session fields the caller wants set follow via
   * `update` (`session.updated`). specs/projects R3 (card P1): a `projectId`
   * rides the additive `session.project.set` frame right after creation —
   * immutable from then on. specs/session R27〔2026-12-26 补〕: the optional
   * `fields` ride one final creation `session.updated` frame (E27). */
  async createSession(projectId?: string, fields?: SessionCreateFields): Promise<SessionState> {
    const sessionId = this.generateId()
    const existing = await this.store.read(sessionId)
    if (existing.length > 0) {
      throw new SessionOrchestrationError('SESSION_EXISTS', `session '${sessionId}' already exists`)
    }
    const { state, events } = await appendCreationFrames(this.logs, sessionId, this.nowIso(), projectId, fields)
    const runtime = await this.register(state)
    for (const event of events) this.publishEvent(event)
    return runtime.state
  }

  /**
   * Startup recovery for one session (S-04 R10 closures, S-01 R15 queue
   * continue); closures are not published — at boot no subscriber exists.
   */
  async attach(sessionId: string): Promise<SessionState> {
    const existing = this.runtimes.get(sessionId)
    if (existing !== undefined) return existing.state
    const state = await this.logs.load(sessionId)
    const runtime = await this.register(state)
    continueRecoveredQueue(runtime)
    return runtime.state
  }

  /** Startup recovery for a list of session ids (the store adapter lists them). */
  async recover(sessionIds: readonly string[]): Promise<SessionState[]> {
    const states: SessionState[] = []
    for (const sessionId of sessionIds) states.push(await this.attach(sessionId))
    return states
  }

  /**
   * `fork` (S-04 R11/R19): copy the prefix into a new session and register it
   * ready to start. The loader's R10 closure frames are appended but not
   * published — a brand-new session id has no subscribers yet.
   */
  async fork(sessionId: string, seq: number): Promise<SessionState> {
    const state = await this.logs.fork(sessionId, seq)
    return (await this.register(state)).state
  }

  // --- session resources -------------------------------------------------------

  get(sessionId: string): SessionState {
    return this.require(sessionId).state
  }

  /** Pinned first, then latest activity first (S-15 R29 ordering). */
  list(): SessionState[] {
    return [...this.runtimes.values()]
      .map((runtime) => runtime.state)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        const at = a.updatedAt ?? ''
        const bt = b.updatedAt ?? ''
        if (at !== bt) return at > bt ? -1 : 1
        return a.id < b.id ? -1 : 1
      })
  }

  /** `PATCH /api/v1/sessions/:id` (S-04 状态机): one `session.updated` frame. */
  async update(sessionId: string, patch: SessionPatch): Promise<SessionState> {
    const runtime = this.require(sessionId)
    const accepted: Record<string, unknown> = {}
    if (patch.title !== undefined) accepted.title = patch.title
    if (patch.pinned !== undefined) accepted.pinned = patch.pinned
    if (patch.archived !== undefined) accepted.archived = patch.archived
    if (patch.model !== undefined) accepted.model = patch.model
    // specs/session R27〔2026-12-26 补〕: the subagent-model leg rides the
    // frame verbatim — an explicit `null` writes the follow value back (E27);
    // the fold ignores anything else.
    if (patch.subagentModel !== undefined) accepted.subagentModel = patch.subagentModel
    // specs/economy R1〔2026-12-27 补〕: the economy switch rides the frame verbatim.
    if (patch.economy !== undefined) accepted.economy = patch.economy
    if (patch.sandbox !== undefined) accepted.sandbox = patch.sandbox
    if (patch.reasoningEffort !== undefined) accepted.reasoningEffort = patch.reasoningEffort
    if (patch.mode !== undefined) accepted.mode = patch.mode
    if (patch.approvalPolicy !== undefined) accepted.approvalPolicy = patch.approvalPolicy
    // specs/session R26 〔2026-12-15 补〕: the sidebar sort key rides the frame
    // verbatim (the fold ignores a non-finite one, E26).
    if (patch.order !== undefined) accepted.order = patch.order
    if (Object.keys(accepted).length === 0) return runtime.state
    const frame: TurnFrame = {
      ts: this.nowIso(),
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch: accepted },
    }
    await this.outbox.enqueue(runtime, { kind: 'frame', frame })
    return runtime.state
  }

  /** `DELETE /api/v1/sessions/:id` (S-04 R21): append, publish, drop the log. */
  async remove(sessionId: string): Promise<void> {
    const runtime = this.require(sessionId)
    if (runtime.machine.status !== 'idle') {
      try {
        runtime.machine.cancel()
      } catch {
        // Already idle between check and cancel — nothing to abort.
      }
    }
    closeRuntime(runtime) // R21〔2026-12-13 补〕: no frame may recreate the log.
    // Card C33〔2026-12-04 补〕: closing the runtime kills its tasks.
    await this.tasks?.drop(sessionId)
    this.outbox.dropQueued(runtime, new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`))
    const ts = this.nowIso()
    const seq = await this.logs.append(sessionId, { ts, sessionId, turnId: null, type: 'session.deleted', payload: { sessionId } })
    this.runtimes.delete(sessionId)
    this.publishEvent({ seq, ts, sessionId, turnId: null, type: 'session.deleted', payload: { sessionId } })
    await this.store.deleteSession(sessionId)
  }

  /**
   * 清空归档 (specs/web R94 修订 · 数据设置接线卡): permanently removes every
   * archived session (one {@link remove} per id — the same close/teardown
   * semantics). Returns the number of purged sessions.
   */
  async purgeArchived(): Promise<number> {
    const ids = this.list()
      .filter((state) => state.archived)
      .map((state) => state.id)
    for (const sessionId of ids) await this.remove(sessionId)
    return ids.length
  }

  /**
   * Archive auto-clean (specs/settings R41): permanently removes archived
   * sessions whose `updatedAt` predates the ISO cutoff (`updatedAt: null`
   * never expires — a session that was never updated is not "old"). Live
   * (unarchived) sessions are untouched.
   */
  async purgeArchivedBefore(cutoffIso: string): Promise<number> {
    const ids = this.list()
      .filter((state) => state.archived && state.updatedAt !== null && state.updatedAt < cutoffIso)
      .map((state) => state.id)
    for (const sessionId of ids) await this.remove(sessionId)
    return ids.length
  }

  // --- turns -------------------------------------------------------------------

  /** `POST …/messages` without `mode` (S-01 R1/R2). Rejects — `BUDGET_EXHAUSTED`
   * (R20 gate first), `SESSION_BUSY` (R1) or `UNPROCESSABLE_NO_MODEL` (R3) —
   * before any frame; R27 auto-title appends its patch first; `done` settles
   * after full drain. */
  async startTurn(sessionId: string, input: TurnInput): Promise<StartedTurn> {
    await assertBudgetOpen(this.options.checkBudget, 'startTurn')
    const runtime = this.require(sessionId)
    this.assertHealthy(runtime)
    // Card C33〔2026-12-04 补〕: user turns timestamp the R42 wake check.
    this.tasks?.markUserTurn(sessionId, this.clock.now())
    if (runtime.state.status === 'idle' && this.resolveModel(sessionId) !== null) {
      applyAutoTitle(runtime.state.title, input, (title) => void this.update(sessionId, { title }).catch(() => {}))
    }
    const done = runtime.machine.start(input).then((outcome) => this.settled(runtime, outcome))
    return { turnId: runtime.machine.activeTurnId ?? '', status: 'running', done }
  }

  /** S-01 R12: busy-only; takes effect at the next model boundary. */
  async steer(sessionId: string, input: TurnInput): Promise<QueuedAcceptance> {
    await assertBudgetOpen(this.options.checkBudget, 'steer')
    this.tasks?.markUserTurn(sessionId, this.clock.now())
    return this.require(sessionId).machine.steer(input)
  }

  /** S-01 R14: busy-only; starts as a new turn after the active one ends. */
  async queue(sessionId: string, input: TurnInput): Promise<QueuedAcceptance> {
    await assertBudgetOpen(this.options.checkBudget, 'queue')
    this.tasks?.markUserTurn(sessionId, this.clock.now())
    return this.require(sessionId).machine.queue(input)
  }

  /** S-01 R17/R19: cancel the active turn; idle sessions raise. */
  cancelTurn(sessionId: string): void {
    this.require(sessionId).machine.cancel()
  }

  /** Card C33〔2026-12-04 补〕: the session task hub (registries + R42 wake)
   * — the tool source and the task routes read it directly. */
  get taskHub(): SessionTaskHub | null {
    return this.tasks
  }

  /** S-01 R16 PATCH: replace the queued text; no frame is emitted. */
  updateQueuedTurn(sessionId: string, turnId: string, text: string): { turnId: string; position: number } {
    const position = this.require(sessionId).machine.editQueued(turnId, text)
    if (position === null) {
      throw new SessionOrchestrationError('QUEUED_TURN_NOT_FOUND', `no queued turn '${turnId}'`)
    }
    return { turnId, position }
  }

  /** S-01 R16 DELETE: drop the item; the rest re-position and re-issue. */
  dropQueuedTurn(sessionId: string, turnId: string): void {
    if (!this.require(sessionId).machine.dropQueued(turnId)) {
      throw new SessionOrchestrationError('QUEUED_TURN_NOT_FOUND', `no queued turn '${turnId}'`)
    }
  }

  /** S-01 R16 POST `…/queue/:turnId/steer`: promote the item to steer. */
  steerQueuedTurn(sessionId: string, turnId: string): void {
    if (!this.require(sessionId).machine.promoteQueued(turnId)) {
      throw new SessionOrchestrationError('QUEUED_TURN_NOT_FOUND', `no queued turn '${turnId}'`)
    }
  }

  /** `POST /api/v1/approvals/:id` (S-03): completes the pending approval; `form`
   * rides the resolution, never in frames; unknown/settled ids raise NOT_FOUND. */
  resolveApproval(approvalId: string, decision: ApprovalDecision, form?: ApprovalResolution['form']): boolean {
    for (const runtime of this.runtimes.values()) {
      if (!runtime.router.pendingApprovalIds().includes(approvalId)) continue
      return runtime.router.resolve(approvalId, { decision, by: 'user', ...(form === undefined ? {} : { form }) })
    }
    throw new SessionOrchestrationError('APPROVAL_NOT_FOUND', `no pending approval '${approvalId}'`)
  }

  /** `POST /api/v1/questions/:questionId` (S-15 R14/R15): answers the pending
   * question on the owning session and publishes its frame through the outbox;
   * errors are the brokers' coded NOT_FOUND/CONFLICT/INVALID_ANSWER. */
  async answerQuestion(questionId: string, answer: QuestionAnswer): Promise<Question> {
    const settled = answerSessionQuestion(this.runtimes.values(), questionId, answer)
    if (settled === null) throw new QuestionBrokerError('QUESTION_NOT_FOUND', `no pending question '${questionId}'`)
    if (settled.frame !== null) await this.outbox.enqueue(settled.runtime, { kind: 'frame', frame: settled.frame })
    return settled.question
  }

  /** S-15 R42 batch: all-or-nothing card submission; see `question-batch.ts`. */
  answerQuestionBatch(items: readonly QuestionBatchAnswerItem[]): Promise<Question[]> {
    return answerSessionQuestionBatch(this.runtimes.values(), items, (runtime, entry) => this.outbox.enqueue(runtime, entry))
  }

  /** Edit-and-resend (S-01 R20/R21, `POST …/messages/:turnId/edit`): requires
   * idle; rewinds before the target `turn.started` (S-04 R12), publishes the
   * rewind marker, rebuilds the machine and starts the new turn (R21). */
  async editAndResend(sessionId: string, turnId: string, input: TurnInput): Promise<StartedTurn> {
    await assertBudgetOpen(this.options.checkBudget, 'editAndResend')
    const runtime = this.require(sessionId)
    this.assertHealthy(runtime)
    this.tasks?.markUserTurn(sessionId, this.clock.now())
    if (runtime.state.status !== 'idle') {
      throw new TurnError('SESSION_BUSY', 'session has an active turn')
    }
    const frames = await this.logs.replay(sessionId, 0)
    const target = findStartedWithInput(frames, turnId)
    if (target === undefined) {
      throw new SessionOrchestrationError('UNPROCESSABLE_REWIND_TARGET', 'no user input to rewind')
    }
    // Seed from the pre-rewind fold; ids stay past every old turn (E15).
    const seeds = idSeeds(runtime.state)
    const state = await this.logs.rewind(sessionId, target.seq - 1)
    runtime.state = state
    runtime.machine = buildTurnMachine(this.machineDeps(), runtime, seeds)
    runtime.recoveredQueue = [...state.queue]
    // R21: the marker publishes before the new turn's first frame.
    await this.publishMarker(runtime, { rewoundToSeq: target.seq - 1 })
    const done = runtime.machine.start(input).then((outcome) => this.settled(runtime, outcome))
    return { turnId: runtime.machine.activeTurnId ?? '', status: 'running', done }
  }

  /** `POST /api/v1/sessions/:id/clear` (R20): truncate messages and context,
   * keep the session (S-04 R13), rebuild the machine, publish the marker.
   * Busy → `SESSION_BUSY` (R20 silent on busy; flagged in report). */
  async clear(sessionId: string): Promise<SessionState> {
    const runtime = this.require(sessionId)
    this.assertHealthy(runtime)
    if (runtime.state.status !== 'idle') {
      throw new TurnError('SESSION_BUSY', 'session has an active turn')
    }
    const seeds = idSeeds(runtime.state)
    const state = await this.logs.clear(sessionId)
    runtime.state = state
    runtime.machine = buildTurnMachine(this.machineDeps(), runtime, seeds)
    runtime.recoveredQueue = [...state.queue]
    await this.publishMarker(runtime, { clearedAt: state.updatedAt ?? this.nowIso() })
    return runtime.state
  }

  // --- internals ---------------------------------------------------------------

  /** Publishes an already-appended `session.updated` marker (rewind/clear). */
  private async publishMarker(runtime: SessionRuntime, patch: Record<string, unknown>): Promise<void> {
    const sessionId = runtime.state.id
    const ts = runtime.state.updatedAt ?? this.nowIso()
    const event: Event = {
      seq: runtime.state.lastSeq,
      ts,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch },
    }
    await this.outbox.enqueue(runtime, { kind: 'event', event })
  }

  private async register(state: SessionState): Promise<SessionRuntime> {
    const sessionId = state.id
    const logger = this.options.logger?.child({ sessionId }) ?? noopLogger
    const router = new ApprovalRouter(this.clock)
    const broker = new PermissionBrokerService({
      // The router holds the pending approvals `resolveApproval` settles,
      // fail-closed on deadline and cancellation (S-03 R16–R18).
      broker: router,
      // Approval ids carry no session, so every broker draws from one sequence.
      nextApprovalId: () => `a_${++this.approvalSequence}`,
      clock: this.clock,
      logger,
      ...(this.options.approvalTimeoutMs !== undefined ? { timeoutMs: this.options.approvalTimeoutMs } : {}),
      // C28: the PermissionRequest hook runtime (specs/hooks/SPEC.md R15).
      ...(this.options.hooks === undefined ? {} : { hooks: this.options.hooks }),
    })
    const questions = new QuestionBrokerService({
      // Pending table `answerQuestion` settles; fail-closed on deadline/cancel.
      clock: this.clock,
      logger,
      ...(this.options.questionTimeoutMs !== undefined ? { timeoutMs: this.options.questionTimeoutMs } : {}),
    })
    // The closures below only read `runtime` once invoked, after the literal.
    const runtime: SessionRuntime = {
      state,
      logger,
      router,
      broker,
      questions,
      outbox: [],
      draining: false,
      error: null,
      recoveredQueue: [...state.queue],
      bridge: { signal: null },
      // specs/projects R4 (card P2): the session's own root — project
      // directory, else the host binding (R8 fallback on resolver failure).
      workspaceRoot: await resolveSessionWorkspaceRoot(this.options, sessionId, logger),
      machine: undefined as unknown as TurnMachine,
      runner: undefined as unknown as ToolCallRunner,
    }
    runtime.runner = createSessionRunner(this.options, runnerContext(runtime))
    runtime.machine = buildTurnMachine(this.machineDeps(), runtime, idSeeds(state))
    this.runtimes.set(sessionId, runtime)
    // Card C33〔2026-12-04 补〕: every runtime carries its task registry.
    this.tasks?.ensure(sessionId)
    return runtime
  }

  /** What the extracted machine builder needs from this service (card C26). */
  private machineDeps(): MachineBuilderDeps {
    return {
      options: this.options,
      catalog: this.catalog,
      chat: this.chat,
      clock: this.clock,
      enqueue: (runtime, entry) => this.outbox.enqueue(runtime, entry),
      onTerminal: (runtime) => continueRecoveredQueue(runtime),
    }
  }

  /** R11 effective model (public seam): session model, else settings default. */
  resolveModel(sessionId: string): ResolvedModel | null {
    return effectiveModel(this.options, this.catalog, this.require(sessionId).state)
  }

  /**
   * R28 (S-07, card R6.4 §4): the permission facts an App-forwarded MCP call
   * is judged with — computed exactly like the runner wiring resolves them
   * (see `permission-context.ts`); `null` for an unknown/disposed session.
   * The composition root wires it into `McpServerService` in a later card.
   */
  sessionPermission(sessionId: string): SessionPermissionContext | null {
    return sessionPermissionContext(this.options, this.runtimes.get(sessionId))
  }

  /** 〔2026-12-11 修订 · 卡 R8.5〕the no-session App facts (see `permission-context.ts`). */
  defaultPermission(): SessionPermissionContext {
    return defaultPermissionContext(this.options)
  }

  private require(sessionId: string): SessionRuntime {
    const runtime = this.runtimes.get(sessionId)
    if (runtime === undefined) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    return runtime
  }

  private assertHealthy(runtime: SessionRuntime): void {
    if (runtime.error !== null) {
      throw new SessionError(
        'SESSION_LOG_CORRUPT',
        `session '${runtime.state.id}' refused further appends: ${runtime.error.message}`,
      )
    }
  }

  /** Waits for the session's outbox to drain, then hands back the outcome. */
  private settled(runtime: SessionRuntime, outcome: TurnOutcome): Promise<TurnOutcome> {
    return flushed(runtime).then(() => outcome)
  }

  private nowIso(): string {
    return new Date(this.clock.now()).toISOString()
  }
}
