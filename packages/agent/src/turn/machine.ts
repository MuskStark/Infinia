/// <reference types="node" />

import type {
  ChatMessage, ChatPort, ChatTool, Clock, JsonValue, Logger, ReasoningEffort, SessionMode, SessionStatus, TurnInput,
} from '@infinia/v2-protocol'

import { autoCompactionOn, DEFAULT_MAX_OUTPUT, planContextCheckpoint, sumUsage } from '../context/index.js'
import type { RecoveryContextState, UsageSnapshot } from '../context/index.js'
import { appendGatedUserMessage, gateTurnCompletion, type HooksRuntime } from '../hooks/index.js'
import { TurnAllocators } from './allocators.js'
import { TurnError } from './errors.js'
import { errorMessage } from './frames.js'
import type { TurnFrame } from './frames.js'
import { DEFAULT_MENTION_MAX_BYTES, type AttachmentLoader } from './input-expansion.js'
import { PendingQueue } from './pending-queue.js'
import { PromptSnapshot } from './prompt-snapshot.js'
import { RepeatCallStreak } from './repeat-streak.js'
import { recoveryBlockOf } from './recovery-block.js'
import { deliverSteerItems } from './steer-delivery.js'
import { compactTurnHistory } from './compaction.js'
import { runStepRounds, DEFAULT_STREAM_RECOVERY_ATTEMPTS } from './recovery.js'
import { runRound } from './round.js'
import type { RoundDeps } from './round.js'
import { newTodoCadence, recordStepCompleted, todoStaleReminderOf } from './todo-cadence.js'
import type { TodoLastChangedAt } from './todo-cadence.js'
import type {
  ActiveTurn,
  ChatFactsResolver,
  ResolvedModel,
  RoundResult,
  Termination,
  TurnMachineOptions,
  TurnOutcome,
  QueuedAcceptance,
} from './types.js'
import { DEFAULT_MAX_TOOL_ROUNDS, DEFAULT_WALL_CLOCK_LIMIT_MS } from './types.js'

import { WallClockGuard } from './wall-clock.js'
import type { ToolCallRunner } from './tool-runner.js'

/** Per-session turn machine (S-01): one active turn, steer/queue, cancel, the
 * ceilings and the S-05 compaction loop. Pure orchestration — I/O only through
 * injected ports; frames leave without `seq`, which the caller's log assigns. */
export class TurnMachine {
  private readonly sessionId: string
  private readonly chat: ChatPort
  private readonly clock: Clock
  private readonly runner: ToolCallRunner
  private readonly onFrame: (frame: TurnFrame) => void
  private readonly resolveModel: () => ResolvedModel | null
  /** R36: per-turn reasoning effort resolver; absent → requests stay without `reasoning`. */
  private readonly reasoningEffort: (() => ReasoningEffort | null | undefined) | undefined
  /** R40: per-request chat facts resolver (compat + model default effort). */
  private readonly chatFacts: ChatFactsResolver | undefined
  /** R41: live session-mode reader; drives the prompt snapshot's variant. */
  private readonly sessionMode: (() => SessionMode | null | undefined) | undefined
  /** R36: the effort captured at this turn's start (a mid-turn PATCH waits for the next turn). */
  private turnReasoningEffort: ReasoningEffort | null | undefined
  private readonly logger: Logger | undefined
  private readonly maxToolRounds: number
  private readonly wallClockLimitMs: number
  /** R35: stream-recovery attempts per turn (default 2, `recovery.ts`). */
  private readonly streamRecoveryAttempts: number
  /** R32: re-resolved before every model request — never a frozen snapshot. */
  private readonly resolveTools: () => readonly ChatTool[]
  /** R33: the per-runtime prompt snapshot (null when no provider is wired). */
  private readonly promptSnapshot: PromptSnapshot | null
  /** R34: the optional compaction recovery-context provider. */
  private readonly recoveryContext: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  /** R27: the compression model's port resolver; absent/null → the session's port. */
  private readonly compactionChat: (() => Promise<ChatPort | null>) | undefined
  private readonly loader: AttachmentLoader | undefined
  private readonly mentionMaxBytes: number
  /** C28: turn-level hook runtime + its spawn cwd; undefined → R16 fast path. */
  private readonly turnHooks: { hooks: HooksRuntime; cwd: string } | undefined
  private readonly pending: PendingQueue
  private readonly onTurnTerminal: ((outcome: TurnOutcome) => void) | undefined

  private currentStatus: SessionStatus = 'idle'
  private active: ActiveTurn | null = null
  private history: ChatMessage[]
  private sessionUsage: UsageSnapshot
  private readonly ids: TurnAllocators
  /** R34: turns started by this runtime; handed to the recovery provider. */
  private turnsStarted = 0
  private cancelRequested = false
  /** R31 repeated-call streak of the active turn (reset per turn / on steer). */
  private readonly repeatStreak = new RepeatCallStreak()
  /** R39: the host-side last-todo-write timestamp provider (absent → never). */
  private readonly todoLastChangedAt: TodoLastChangedAt | undefined
  /** R10 ceiling with the R36〔2026-12-03 补〕 question-wait freeze (`tripped` inside). */
  private readonly wallClock: WallClockGuard
  private settleWaiters: Array<() => void> = []

  constructor(private readonly options: TurnMachineOptions) {
    this.sessionId = options.sessionId
    this.chat = options.chat
    this.clock = options.clock
    this.runner = options.runner
    this.onFrame = options.onFrame
    this.resolveModel = options.resolveModel
    this.reasoningEffort = options.reasoningEffort
    this.chatFacts = options.chatFacts
    this.sessionMode = options.sessionMode
    this.logger = options.logger
    this.maxToolRounds = options.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS
    this.wallClockLimitMs = options.wallClockLimitMs ?? DEFAULT_WALL_CLOCK_LIMIT_MS
    this.streamRecoveryAttempts = options.streamRecoveryAttempts ?? DEFAULT_STREAM_RECOVERY_ATTEMPTS
    // R32: a static directory adapts to a constant resolver.
    const configuredTools = options.tools
    this.resolveTools = typeof configuredTools === 'function' ? configuredTools : (): readonly ChatTool[] => configuredTools ?? []
    this.promptSnapshot = options.systemPrompt === undefined ? null : new PromptSnapshot(options.systemPrompt)
    this.recoveryContext = options.recoveryContext
    this.compactionChat = options.compactionChat
    this.todoLastChangedAt = options.todoLastChangedAt
    this.loader = options.attachmentLoader
    this.mentionMaxBytes = options.mentionMaxBytes ?? DEFAULT_MENTION_MAX_BYTES
    this.turnHooks = options.hooks === undefined ? undefined : { hooks: options.hooks, cwd: options.workspaceRoot ?? '' }
    this.onTurnTerminal = options.onTurnTerminal
    this.wallClock = new WallClockGuard({ clock: options.clock, onLimit: () => this.active?.controller.abort() })
    this.history = [...(options.initialHistory ?? [])]
    this.sessionUsage = options.initialUsage ?? { inputTokens: 0, outputTokens: 0 }
    // R1.6: recovery/fork seed the allocators past the ids already in the log.
    this.ids = new TurnAllocators({
      sessionId: options.sessionId,
      clock: options.clock,
      ...(options.firstTurnNumber === undefined ? {} : { firstTurnNumber: options.firstTurnNumber }),
      ...(options.firstMessageNumber === undefined ? {} : { firstMessageNumber: options.firstMessageNumber }),
    })
    this.pending = new PendingQueue({
      allocateTurnId: () => this.ids.nextTurnId(),
      publishQueued: ({ turnId, position, text }) =>
        this.publish({ ...this.envelope(turnId), type: 'turn.queued', payload: { turnId, position, text } }),
    })
  }

  /** Session resource status (S-01 R22): idle / running / awaiting-approval. */
  get status(): SessionStatus {
    return this.currentStatus
  }
  /** Id of the active turn, or `null` while idle. */
  get activeTurnId(): string | null {
    return this.active?.turnId ?? null
  }
  /**
   * 〔2026-12-30 补 · 安全审查, specs/permission R26〕whether the ACTIVE turn
   * began with no user input (the background-task completion wake). The
   * session runner reads this live per tool call to judge with
   * `unattended:true`; false whenever idle or on a typed user turn.
   */
  get activeTurnUnattended(): boolean {
    return this.active?.unattended ?? false
  }

  /** S-01 R1/R2: only an idle session starts; no frame on rejection. */
  start(input: TurnInput): Promise<TurnOutcome> {
    return this.beginTurn(input, this.ensureStartable(), this.ids.nextTurnId())
  }

  /** R1.6 recovery (S-01 R15): start a restored queued item, reusing the id
   * it got at accept time (the fold removes queue entries by it). */
  startQueued(turnId: string, input: TurnInput): Promise<TurnOutcome> {
    return this.beginTurn(input, this.ensureStartable(), turnId)
  }

  /** Guards of R1/R3 shared by `start` and `startQueued`. */
  private ensureStartable(): ResolvedModel {
    if (this.currentStatus !== 'idle') {
      throw new TurnError('SESSION_BUSY', 'session has an active turn')
    }
    const model = this.resolveModel()
    if (model === null) {
      throw new TurnError('UNPROCESSABLE_NO_MODEL', 'no model configured for session')
    }
    return model
  }
  /** S-01 R12: busy-only; the item takes effect at the next model boundary. */
  steer(input: TurnInput): QueuedAcceptance {
    this.requireBusy()
    return this.pending.accept(input, 'steer')
  }
  /** S-01 R14: busy-only; starts as a new turn after the active one ends. */
  queue(input: TurnInput): QueuedAcceptance {
    this.requireBusy()
    return this.pending.accept(input, 'queue')
  }
  /** S-01 R17: abort the turn; the loop settles into `turn.cancelled`. */
  cancel(): void {
    this.requireBusy()
    this.cancelRequested = true
    this.active?.controller.abort()
  }
  /** 〔2026-12-13 补 · 代码审查〕the session is gone: drop every pending item. */
  dispose(): void {
    this.pending.clear()
  }
  /** The idle guard of R12/R14/R17/R19: steer, queue and cancel need a turn. */
  private requireBusy(): void {
    if (this.currentStatus === 'idle') {
      throw new TurnError('UNPROCESSABLE_SESSION_IDLE', 'session is idle')
    }
  }

  /** S-01 R16 PATCH: replace the queued text (no frame); `null` if not queued. */
  editQueued(turnId: string, text: string): number | null {
    return this.pending.edit(turnId, text)
  }
  /** S-01 R16 DELETE: drop the item; the rest re-number and re-issue. */
  dropQueued(turnId: string): boolean {
    return this.pending.drop(turnId)
  }
  /** S-01 R16 POST `…/queue/:turnId/steer`: queue → steer (next boundary). */
  promoteQueued(turnId: string): boolean {
    return this.pending.promote(turnId)
  }

  whenSettled(): Promise<void> {
    if (this.currentStatus === 'idle' && this.pending.length === 0) return Promise.resolve()
    return new Promise((resolve) => { this.settleWaiters.push(resolve) })
  }

  private beginTurn(rawInput: TurnInput, model: ResolvedModel, turnId: string): Promise<TurnOutcome> {
    // 〔2026-12-30 补 · 安全审查, specs/turn R42 补〕provenance: only the wake
    // path writes `notification`; every other entry normalizes to `user` and
    // the published `turn.started.input` carries the normalized value.
    const input: TurnInput = rawInput.origin === undefined ? { ...rawInput, origin: 'user' } : rawInput
    const controller = new AbortController()
    const active: ActiveTurn = {
      turnId,
      startedAtMs: this.clock.now(),
      controller,
      toolRounds: 0,
      turnUsage: { inputTokens: 0, outputTokens: 0 },
      streamRecoveries: 0,
      todoCadence: newTodoCadence(),
      stopContinued: false,
      unattended: input.origin === 'notification',
    }
    this.active = active
    this.currentStatus = 'running'
    this.cancelRequested = false
    this.turnsStarted += 1
    this.turnReasoningEffort = this.reasoningEffort?.()
    this.repeatStreak.reset()
    this.wallClock.arm(this.wallClockLimitMs)
    this.publish({ ...this.envelope(turnId), type: 'turn.started', payload: { turnId, input } })
    this.logger?.debug('turn started', { sessionId: this.sessionId, turnId })
    return this.expandInputAndRun(active, model, input).catch((error: unknown) => this.crashTurn(active, error))
  }

  /** R24/R25 expansion, then the rounds; C28 R12 gates the message (R12/R16). */
  private expandInputAndRun(active: ActiveTurn, model: ResolvedModel, input: TurnInput): Promise<TurnOutcome> {
    const gate = appendGatedUserMessage({ ...this.hookDeps(active), loader: this.loader, mentionMaxBytes: this.mentionMaxBytes, input })
    if (gate === null) return this.runTurn(active, model)
    return gate.then((denied) => this.runTurn(active, model, denied === null ? undefined : { kind: 'failed', error: denied }))
  }

  private hookDeps(active: ActiveTurn) {
    return { hooks: this.turnHooks?.hooks, cwd: this.turnHooks?.cwd ?? '', sessionId: this.sessionId, turnId: active.turnId,
      signal: active.controller.signal, log: this.logger, history: this.history, active }
  }

  private async runTurn(active: ActiveTurn, model: ResolvedModel, preset?: Termination): Promise<TurnOutcome> {
    let termination = preset ?? (await this.driveTurn(active, model))
    let outcome: TurnOutcome
    if (termination.kind === 'completed') {
      const usage = { ...active.turnUsage }
      const durationMs = Math.max(0, this.clock.now() - active.startedAtMs)
      this.publish({
        ...this.envelope(active.turnId),
        type: 'turn.completed',
        payload: { turnId: active.turnId, usage, durationMs },
      })
      outcome = { turnId: active.turnId, status: 'completed', usage, durationMs }
    } else if (termination.kind === 'failed') {
      this.publish({
        ...this.envelope(active.turnId),
        type: 'turn.failed',
        payload: { turnId: active.turnId, error: termination.error },
      })
      outcome = { turnId: active.turnId, status: 'failed', error: termination.error }
    } else {
      this.publish({
        ...this.envelope(active.turnId),
        type: 'turn.cancelled',
        payload: { turnId: active.turnId },
      })
      outcome = { turnId: active.turnId, status: 'cancelled' }
    }
    this.finishTurn(active, outcome)
    return outcome
  }

  /** C28 R13: each normal completion passes the Stop gate (continue once per turn). */
  private driveTurn(active: ActiveTurn, model: ResolvedModel): Promise<Termination> {
    return this.driveRounds(active, model).then((termination) => {
      if (termination.kind !== 'completed') return termination
      return gateTurnCompletion({ ...this.hookDeps(active), completed: termination, cancelled: { kind: 'cancelled' } as const }, () =>
        this.driveRounds(active, model),
      )
    })
  }

  /** The round-driving loop the Stop gate wraps (S-01 R8–R17). */
  private async driveRounds(active: ActiveTurn, model: ResolvedModel): Promise<Termination> {
    for (;;) {
      if (this.cancelRequested) return { kind: 'cancelled' }
      const stop = await this.modelStep(active, model)
      if (stop !== null) return stop
      recordStepCompleted(active.todoCadence, this.clock.now())
      // R13/R25: a cancelled / wall-clock-tripped turn delivers nothing more.
      await deliverSteerItems({
        pending: this.pending, active, cancelRequested: this.cancelRequested,
        loader: this.loader, mentionMaxBytes: this.mentionMaxBytes,
        sessionId: this.sessionId, history: this.history,
        onDequeued: () => this.repeatStreak.reset(),
        publish: (frame) => this.publish(frame),
        envelope: (turnId) => this.envelope(turnId),
      })
    }
  }

  /** One model step: the proactive S-05 checkpoint, then the R30/R35 loop of
   * `recovery.ts`; null when the step backfilled tool results. */
  private async modelStep(active: ActiveTurn, model: ResolvedModel): Promise<Termination | null> {
    // S-05 R5/R15 (R5b/R25〔2026-12-13 补〕): policy-gated checkpoint before assembly.
    const plan = planContextCheckpoint({
      history: this.history,
      tools: this.resolveTools(),
      contextWindow: model.contextWindow, maxOutput: model.maxOutput ?? DEFAULT_MAX_OUTPUT,
      policy: model.policy,
    })
    if (plan.action === 'overflow') return { kind: 'failed', error: plan.error }
    // R37〔2026-12-04 补〕(S-05 R24): adopt a microcompacted working set —
    // the request and any later compaction see the cleared history.
    if (plan.history !== undefined) this.history = [...plan.history]
    if (plan.action === 'compact') {
      const stop = await this.compactHistory(active, model, plan.budget)
      if (stop !== null) return stop
    }
    return runStepRounds({
      runRound: () => runRound(this.roundDeps(active, model), active, model),
      compactReactive: () => this.compactHistory(active, model),
      isCancelled: () => this.cancelRequested,
      isWallClockTripped: () => this.wallClock.tripped,
      recoveryBudget: () => this.streamRecoveryAttempts - active.streamRecoveries,
      consumeRecovery: () => {
        active.streamRecoveries += 1
        this.logger?.debug('stream recovery retry scheduled', {
          sessionId: this.sessionId,
          turnId: active.turnId,
          attempt: active.streamRecoveries,
          maxAttempts: this.streamRecoveryAttempts,
        })
      },
    })
  }

  /** The S-05 compaction closed loop (`turn/compaction.ts`); adopts the new history.
   * R5b/R27〔2026-12-13 补〕: auto-compaction off → the reactive overflow path fails;
   * the summary request may ride the configured compression model's port. */
  private async compactHistory(active: ActiveTurn, model: ResolvedModel, budget?: number): Promise<Termination | null> {
    if (model.policy !== undefined && !autoCompactionOn(model.policy)) {
      return { kind: 'failed', error: { code: 'CONTEXT_OVERFLOW', message: 'context management is disabled; the request exceeded the model budget' } }
    }
    const compactionChat = this.compactionChat === undefined ? undefined : await this.compactionChat()
    return compactTurnHistory(
      {
        history: this.history,
        tools: this.resolveTools(),
        chat: compactionChat ?? this.chat,
        recoveryContext: this.recoveryContext,
        logger: this.logger,
        publish: (frame) => this.publish(frame),
        envelope: (turnId) => this.envelope(turnId),
        onApplied: (history) => {
          this.history = history
          // R33a: the compaction breaks the frozen prefix — re-render once, then freeze.
          this.promptSnapshot?.invalidate()
        },
      },
      { sessionId: this.sessionId, turnsStarted: this.turnsStarted, turnId: active.turnId, controller: active.controller },
      model,
      budget,
    )
  }

  private finishTurn(active: ActiveTurn, outcome: TurnOutcome): void {
    this.wallClock.stop()
    this.active = null
    this.currentStatus = 'idle'
    this.logger?.debug('turn finished', { sessionId: this.sessionId, turnId: active.turnId, status: outcome.status })
    this.onTurnTerminal?.(outcome)
    this.continueQueue()
  }

  /**
   * R15〔2026-12-13 补 · 代码审查〕: after a terminal frame every pending
   * item reaches a state of its own — with no model each one fails explicitly
   * (`turn.failed`, R3), otherwise the lowest-position item starts. A throw
   * here never leaves the queue stranded behind an idle machine.
   */
  private continueQueue(): void {
    try {
      const model = this.resolveModel()
      for (;;) {
        const next = this.pending.shift()
        if (next === undefined) break
        if (model === null) {
          const error = { code: 'UNPROCESSABLE_NO_MODEL', message: 'no model configured for session' }
          this.publish({ ...this.envelope(next.turnId), type: 'turn.failed', payload: { turnId: next.turnId, error } })
          this.onTurnTerminal?.({ turnId: next.turnId, status: 'failed', error })
          continue
        }
        void this.beginTurn(next.input, model, next.turnId).catch((error: unknown) => {
          this.logger?.error('turn loop crashed', {
            sessionId: this.sessionId,
            turnId: next.turnId,
            message: errorMessage(error),
          })
        })
        return
      }
    } catch (error) {
      this.logger?.error('turn queue continuation crashed', { sessionId: this.sessionId, message: errorMessage(error) })
    }
    this.notifySettled()
  }

  /**
   * 〔2026-12-13 补 · 代码审查〕last resort of `beginTurn`: a throw the loop
   * did not classify settles the turn as `turn.failed` (`UPSTREAM_ERROR`, R11)
   * and releases the machine, so the session never stays `running`.
   */
  private crashTurn(active: ActiveTurn, error: unknown): TurnOutcome {
    const failure = { code: 'UPSTREAM_ERROR', message: errorMessage(error) }
    this.logger?.error('turn loop crashed', { sessionId: this.sessionId, turnId: active.turnId, message: failure.message })
    if (this.active !== active) {
      // The turn already settled; only the queue continuation may be stranded.
      if (this.currentStatus === 'idle') this.continueQueue()
      return { turnId: active.turnId, status: 'failed', error: failure }
    }
    try {
      this.publish({ ...this.envelope(active.turnId), type: 'turn.failed', payload: { turnId: active.turnId, error: failure } })
    } finally {
      this.finishTurn(active, { turnId: active.turnId, status: 'failed', error: failure })
    }
    return { turnId: active.turnId, status: 'failed', error: failure }
  }

  /** The state handed to `runRound`: fresh per round, so a compaction-swapped
   * history array is picked up and R32's tool resolver runs once per request. */
  private roundDeps(active: ActiveTurn, model: ResolvedModel): RoundDeps {
    const snapshot = this.promptSnapshot
    return {
      chat: this.chat,
      clock: this.clock,
      history: this.history,
      runner: this.runner,
      tools: this.resolveTools(),
      reasoningEffort: this.turnReasoningEffort,
      chatFacts: this.chatFacts,
      // R41: the session mode rides the snapshot key — a flip re-renders once.
      systemPrompt: snapshot === null ? undefined : () => snapshot.resolve(model.modelId, `${this.sessionMode?.() ?? 'default'}${this.options.sessionEconomy?.() ? '|economy' : ''}`),
      maxToolRounds: this.maxToolRounds,
      recordExecutedCall: (name: string, input: Record<string, JsonValue>) => this.repeatStreak.record(name, input),
      todoReminder: () => todoStaleReminderOf(active.todoCadence, this.todoLastChangedAt),
      publish: (frame) => this.publish(frame),
      envelope: (turnId) => this.envelope(turnId),
      allocateMessageId: () => this.ids.nextMessageId(),
      pauseWallClock: () => this.wallClock.pause(),
      resumeWallClock: () => this.wallClock.resume(),
      setSessionStatus: (status) => {
        this.currentStatus = status
      },
      // C2〔2026-12-04 补〕: accumulate on the S-06 R19 terms — the optional
      // vendor breakdown sums over the values that are defined.
      addSessionUsage: (usage) => {
        this.sessionUsage = sumUsage([this.sessionUsage, usage])
        return this.sessionUsage
      },
    }
  }

  private notifySettled(): void {
    if (this.currentStatus !== 'idle' || this.pending.length > 0) return
    const waiters = this.settleWaiters
    this.settleWaiters = []
    for (const waiter of waiters) waiter()
  }

  private publish(frame: TurnFrame): void {
    this.onFrame(frame)
  }

  private envelope(turnId: string): { ts: string; sessionId: string; turnId: string } {
    return this.ids.envelope(turnId)
  }
}
