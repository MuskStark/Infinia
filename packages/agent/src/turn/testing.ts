/// <reference types="node" />

import { FakeClock } from '@infinia/v2-protocol'
import type { ChatEvent, ChatPort, ChatRequest, ChatMessage, ChatTool, ReasoningEffort, SessionMode } from '@infinia/v2-protocol'

import type { RecoveryContextState } from '../context/recovery.js'
import type { HooksRuntime } from '../hooks/index.js'
import type { ToolResult } from '../tools/types.js'
import { TurnMachine } from './machine.js'
import type { TurnFrame } from './frames.js'
import type { AttachmentLoader } from './input-expansion.js'
import type { ChatFactsResolver, ResolvedModel } from './types.js'
import type { ToolCallEvent, ToolCallOutcome, ToolCallRunContext, ToolCallRunner, TurnToolCall } from './tool-runner.js'

/** Spec E-example fixture time: 2026-12-02T08:00:00.000Z. */
export const TURN_TEST_EPOCH: number = Date.parse('2026-12-02T08:00:00.000Z')

/** One scripted stream step; `at` advances the fake clock to that absolute ms. */
export interface ScriptedStreamStep {
  at?: number | undefined
  event?: ChatEvent | undefined
  /** Resolves only once the stream signal aborts (cancel / wall-clock tests). */
  holdUntilAbort?: boolean | undefined
  /** Throws an adapter error with this message (R28 stream-failure tests). */
  throws?: string | undefined
  /** The thrown adapter error carries this classification code (R30 tests). */
  errorCode?: string | undefined
  /** The thrown adapter error is marked retryable (R35 stream-recovery tests). */
  retryable?: boolean | undefined
}

export interface ScriptedStream {
  /** Advances the clock to this absolute ms when `stream()` is entered. */
  startAt?: number | undefined
  steps: readonly ScriptedStreamStep[]
}

/**
 * Scripted `ChatPort` for turn tests: each `stream` call consumes the next
 * script, moving the fake clock as it goes so frame `ts` values are exact,
 * and records requests and signals for assertions.
 */
export class ScriptedChatPort implements ChatPort {
  readonly requests: ChatRequest[] = []
  readonly signals: AbortSignal[] = []

  private readonly clock: FakeClock
  private readonly scripts: ScriptedStream[] = []

  constructor(clock: FakeClock, scripts?: readonly ScriptedStream[]) {
    this.clock = clock
    if (scripts !== undefined) this.scripts.push(...scripts)
  }

  enqueue(script: ScriptedStream): void {
    this.scripts.push(script)
  }

  stream(request: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    this.requests.push(request)
    this.signals.push(signal)
    const script = this.scripts.shift()
    if (script === undefined) {
      throw new Error('ScriptedChatPort: no scripted stream queued for this stream() call')
    }
    if (script.startAt !== undefined) this.advanceTo(script.startAt)
    return this.iterate(script, signal)
  }

  private async *iterate(script: ScriptedStream, signal: AbortSignal): AsyncIterable<ChatEvent> {
    for (const step of script.steps) {
      if (step.at !== undefined) this.advanceTo(step.at)
      if (step.holdUntilAbort === true) {
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          const timer = this.clock.setTimeout(resolve, 3600000)
          signal.addEventListener('abort', () => {
            timer.cancel()
            resolve()
          }, { once: true })
        })
        return
      }
      if (step.throws !== undefined) {
        const error: Error & { code?: string; retryable?: boolean } = new Error(step.throws)
        if (step.errorCode !== undefined) error.code = step.errorCode
        if (step.retryable !== undefined) error.retryable = step.retryable
        throw error
      }
      if (step.event !== undefined) yield step.event
    }
  }

  private advanceTo(at: number): void {
    this.clock.advance(Math.max(0, at - this.clock.now()))
  }
}

export interface FakeRunnerStep {
  /** Frames emitted when the call starts. */
  start?: readonly ToolCallEvent[] | undefined
  /** Frames emitted when the call settles. */
  end?: readonly ToolCallEvent[] | undefined
  /** Hold until `release()` or the signal aborts. */
  hold?: boolean | undefined
  /** Advance the fake clock by this many ms at start and at settle. */
  advanceMs?: number | undefined
  result?: ToolResult | undefined
}

/**
 * Handwritten `ToolCallRunner` fake (card R1.4): shifts one step per call,
 * defaulting to an auto-completing read-tool step. Held steps wait for
 * `release()` or the turn signal, mirroring the R17 contract.
 */
export class FakeToolRunner implements ToolCallRunner {
  readonly calls: TurnToolCall[] = []
  readonly signals: AbortSignal[] = []

  private readonly clock: FakeClock
  private readonly steps: FakeRunnerStep[]
  private releases: Array<() => void> = []

  constructor(clock: FakeClock, steps?: readonly FakeRunnerStep[]) {
    this.clock = clock
    this.steps = steps !== undefined ? [...steps] : []
  }

  /** Release every held call. */
  release(): void {
    const pending = this.releases
    this.releases = []
    for (const release of pending) release()
  }

  async run(call: TurnToolCall, context: ToolCallRunContext): Promise<ToolCallOutcome> {
    this.calls.push(call)
    this.signals.push(context.signal)
    const step = this.steps.shift()
    const target = { callId: call.callId, tool: call.name, effect: 'read' as const, target: call.name }
    const start = step?.start ?? [
      { type: 'tool.call.created', payload: { ...target } },
      { type: 'tool.call.running', payload: { ...target } },
    ]
    const end = step?.end ?? [
      { type: 'tool.call.completed', payload: { ...target, durationMs: 0, summary: `ran ${call.name}` } },
    ]
    if (step?.advanceMs !== undefined) this.clock.advance(step.advanceMs)
    for (const event of start) context.emit(event)
    if (step?.hold === true) {
      await new Promise<void>((resolve) => {
        if (context.signal.aborted) {
          resolve()
          return
        }
        const timer = this.clock.setTimeout(resolve, 3600000)
        this.releases.push(resolve)
        context.signal.addEventListener('abort', () => {
          timer.cancel()
          resolve()
        }, { once: true })
      })
    }
    if (step?.advanceMs !== undefined) this.clock.advance(step.advanceMs)
    for (const event of end) context.emit(event)
    return { result: step?.result ?? { ok: true, output: `done:${call.name}` } }
  }
}

export interface TestRig {
  clock: FakeClock
  chat: ScriptedChatPort
  runner: FakeToolRunner
  frames: TurnFrame[]
  machine: TurnMachine
}

export interface TestRigOptions {
  scripts?: readonly ScriptedStream[] | undefined
  runnerSteps?: readonly FakeRunnerStep[] | undefined
  maxToolRounds?: number | undefined
  wallClockLimitMs?: number | undefined
  resolveModel?: (() => ResolvedModel | null) | undefined
  initialHistory?: readonly ChatMessage[] | undefined
  /** Static directory or per-request resolver (R32 tests). */
  tools?: readonly ChatTool[] | (() => readonly ChatTool[]) | undefined
  /** R33 prompt-snapshot tests: the frozen system prompt provider. */
  systemPrompt?: (() => string | null) | undefined
  /** R34 recovery-context tests: the compaction recovery block provider. */
  recoveryContext?: ((state: RecoveryContextState) => Promise<string | null>) | undefined
  /** R27 tests: the compression model's port resolver. */
  compactionChat?: (() => Promise<ChatPort | null>) | undefined
  /** R35 stream-recovery tests: the per-turn retry budget (default 2). */
  streamRecoveryAttempts?: number | undefined
  /** R39 todo-cadence tests: the host's last-todo-write timestamp provider. */
  todoLastChangedAt?: (() => Promise<string | number | null>) | undefined
  /** R36 reasoning-effort tests: the per-turn effort resolver. */
  reasoningEffort?: (() => ReasoningEffort | null | undefined) | undefined
  /** R40 chat-facts tests: the per-request compat/effort resolver. */
  chatFacts?: ChatFactsResolver | undefined
  /** R41 plan-prompt tests: the live session-mode reader. */
  sessionMode?: (() => SessionMode | null | undefined) | undefined
  sessionEconomy?: (() => boolean | undefined) | undefined
  /** R24/R25 expansion seam for the input tests. */
  attachmentLoader?: AttachmentLoader | undefined
  mentionMaxBytes?: number | undefined
  /** C28 (specs/hooks/SPEC.md R12/R13): turn-level hook runtime for the event tests. */
  hooks?: HooksRuntime | undefined
  /** C28: the hooks' spawn cwd (R9); defaults to ''. */
  workspaceRoot?: string | undefined
}

/** Common S-01 fixture: session `s_1`, fake clock at the spec epoch. */
export function createTestMachine(options?: TestRigOptions): TestRig {
  const clock = new FakeClock(TURN_TEST_EPOCH)
  const chat = new ScriptedChatPort(clock, options?.scripts)
  const runner = new FakeToolRunner(clock, options?.runnerSteps)
  const frames: TurnFrame[] = []
  const machine = new TurnMachine({
    sessionId: 's_1',
    chat,
    clock,
    runner,
    onFrame: (frame) => {
      frames.push(frame)
    },
    resolveModel: options?.resolveModel ?? (() => ({ modelId: 'test-model', contextWindow: 200000 })),
    ...(options?.maxToolRounds !== undefined ? { maxToolRounds: options.maxToolRounds } : {}),
    ...(options?.wallClockLimitMs !== undefined ? { wallClockLimitMs: options.wallClockLimitMs } : {}),
    ...(options?.tools !== undefined ? { tools: options.tools } : {}),
    ...(options?.systemPrompt !== undefined ? { systemPrompt: options.systemPrompt } : {}),
    ...(options?.recoveryContext !== undefined ? { recoveryContext: options.recoveryContext } : {}),
    ...(options?.compactionChat !== undefined ? { compactionChat: options.compactionChat } : {}),
    ...(options?.streamRecoveryAttempts !== undefined
      ? { streamRecoveryAttempts: options.streamRecoveryAttempts }
      : {}),
    ...(options?.todoLastChangedAt !== undefined ? { todoLastChangedAt: options.todoLastChangedAt } : {}),
    ...(options?.reasoningEffort !== undefined ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options?.chatFacts !== undefined ? { chatFacts: options.chatFacts } : {}),
    ...(options?.sessionMode !== undefined ? { sessionMode: options.sessionMode } : {}),
    ...(options?.sessionEconomy !== undefined ? { sessionEconomy: options.sessionEconomy } : {}),
    ...(options?.initialHistory !== undefined ? { initialHistory: [...options.initialHistory] } : {}),
    ...(options?.attachmentLoader !== undefined ? { attachmentLoader: options.attachmentLoader } : {}),
    ...(options?.mentionMaxBytes !== undefined ? { mentionMaxBytes: options.mentionMaxBytes } : {}),
    ...(options?.hooks !== undefined ? { hooks: options.hooks } : {}),
    ...(options?.workspaceRoot !== undefined ? { workspaceRoot: options.workspaceRoot } : {}),
  })
  return { clock, chat, runner, frames, machine }
}

/** Polls (real timers) until the condition holds; throws after ~2s. */
export async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('waitFor: condition did not hold within the timeout')
}
