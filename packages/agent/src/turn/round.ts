/// <reference types="node" />

import type {
  ChatMessage,
  ChatPort,
  ChatRequest,
  ChatEvent,
  ChatTool,
  Clock,
  JsonValue,
  ReasoningEffort,
  SessionStatus,
} from '@infinia/v2-protocol'

import { resolveReasoning } from '../providers/reasoning.js'
import { usageUpdated, sumUsage } from '../context/usage.js'
import type { UsageSnapshot } from '../context/usage.js'
import { appendStepToHistory, errorMessage, requestTextOf } from './frames.js'
import { isRetryableStreamError } from './recovery.js'
import { executeStepCalls } from './tool-scheduler.js'
import type { TurnFrame } from './frames.js'
import type {
  ActiveTurn,
  AssembledCallAcc,
  ChatFactsResolver,
  OpenPart,
  ResolvedModel,
  RoundResult,
  SystemPromptProvider,
  TurnChatFacts,
} from './types.js'
import type { ToolCallEvent, ToolCallRunner } from './tool-runner.js'


/**
 * Per-round stream consumption (S-01 R5–R7), extracted verbatim from
 * `machine.ts` (loop-gap card C2a Step 0) as a pure move: the machine sat at
 * the 500-line gate and this is the piece the stream-failure card grows next.
 * No behaviour change — the machine hands its state in as {@link RoundDeps}
 * (history array, publish/envelope callbacks, clock, id allocator, chat port,
 * wall-clock freeze hooks, session-status flips, usage accumulator).
 */
export interface RoundDeps {
  chat: ChatPort
  clock: Clock
  /** Live working history (R4a 补): the round appends the step and results. */
  history: ChatMessage[]
  runner: ToolCallRunner
  /** Resolved tool directory snapshot for this round's request (R4c; R32
   * re-resolves it before every model request). */
  tools: readonly ChatTool[]
  /** Per-round system prompt provider (宿主接线卡: S-08 R6 / S-09 R7). */
  systemPrompt: SystemPromptProvider | undefined
  /**
   * R36〔2026-12-04 补〕: the effort captured at this turn's start; every
   * request of the turn spreads it as `reasoning:{effort}` (S-06 R20, via
   * `resolveReasoning`). `null`/undefined → the request carries no `reasoning`
   * field at all (provider default).
   */
  reasoningEffort?: ReasoningEffort | null | undefined
  /**
   * R40〔2026-12-04 补〕: the session's resolved chat facts (model override's
   * compat rules + default effort), resolved once per request assembly by
   * the injected resolver (`null`/undefined → nothing stamped; the session
   * effort above always wins over the facts' model default).
   */
  chatFacts?: ChatFactsResolver | undefined
  /** Tool-call round ceiling (R9). */
  maxToolRounds: number
  /**
   * R31〔2026-12-04 补〕: called once per judged-and-executed call, in model
   * order, against the active turn's repeated-call streak. Returns the
   * model-visible reminder text when the call first crosses the threshold
   * (3rd identical consecutive call), null otherwise.
   */
  recordExecutedCall(name: string, input: Record<string, JsonValue>): string | null
  /**
   * R39〔2026-12-04 补〕: stale-todo reminder check consulted before each
   * tool result is built (the machine latches it once per turn). Absent →
   * nothing is ever appended and the rounds keep their pre-R39 timing.
   */
  todoReminder?: (() => string | null | Promise<string | null>) | undefined
  /** Frame sink (R23): frames leave without `seq`; the caller's log assigns. */
  publish(frame: TurnFrame): void
  envelope(turnId: string): { ts: string; sessionId: string; turnId: string }
  allocateMessageId(): string
  /** R36〔2026-12-03 补〕question-wait freeze hooks of the wall-clock guard. */
  pauseWallClock(): void
  resumeWallClock(): void
  /** S-01/S-03 status flips while an approval is pending. */
  setSessionStatus(status: SessionStatus): void
  /**
   * R6 session-cumulative usage accumulator; returns the new cumulative (the
   * `usage.updated` payload carries exactly it).
   */
  addSessionUsage(usage: UsageSnapshot): UsageSnapshot
}

/** R28b〔2026-12-04 改〕: synthetic failure text (and frame code) of a
 * committed call the stream cut off before it could be judged and executed —
 * phrased for the R35 retry: the model may re-issue the call. */
const UPSTREAM_INTERRUPTED_MESSAGE = 'model stream interrupted; the call was not run, retry if still needed'

/**
 * R30〔2026-12-04 补〕: true when the thrown value carries the S-06 码表
 * provider overflow classification — the driving loop's cue for its
 * once-per-model-step reactive compaction. Structural check: the agent core
 * sees the adapter's classified error, not its class.
 */
function isContextOverflowError(error: unknown): boolean {
  return error instanceof Error && (error as Error & { code?: unknown }).code === 'UPSTREAM_CONTEXT_OVERFLOW'
}

/** The classified failure of one thrown stream (R28/R30/R35); null when none. */
interface StreamFailure {
  upstreamFailure: { code: string; message: string } | null
  overflow: boolean
  retryable: boolean
}

/** R11/R28 classification; an aborted turn records nothing (a cancel is never retried). */
function classifyStreamError(error: unknown, signal: AbortSignal): StreamFailure {
  if (signal.aborted) return { upstreamFailure: null, overflow: false, retryable: false }
  return {
    upstreamFailure: { code: 'UPSTREAM_ERROR', message: errorMessage(error) },
    overflow: isContextOverflowError(error),
    retryable: isRetryableStreamError(error),
  }
}

/** One round: consume the model stream, append the step, execute its calls. */
export async function runRound(deps: RoundDeps, active: ActiveTurn, model: ResolvedModel): Promise<RoundResult> {
  const turnId = active.turnId
  const signal = active.controller.signal
  const assembled = assembleRequest(deps)
  const request = assembled instanceof Promise ? await assembled : assembled
  // 〔2026-12-13 补 · 代码审查〕R11: a port whose `stream()` throws before
  // returning an iterable is the same upstream failure as one that throws
  // mid-stream — classified below, never a rejection out of the round.
  const failure: StreamFailure = { upstreamFailure: null, overflow: false, retryable: false }
  let stream: AsyncIterable<ChatEvent> | undefined
  try {
    stream = deps.chat.stream(request, signal)
  } catch (error) {
    Object.assign(failure, classifyStreamError(error, signal))
  }
  // Yield once so `start()` returns before the first frame publishes (E4/E6).
  await Promise.resolve()
  const textPart: OpenPart = { messageId: deps.allocateMessageId(), part: 'text', startedAtMs: deps.clock.now() }
  deps.publish({ ...deps.envelope(turnId), type: 'message.started', payload: { messageId: textPart.messageId, part: 'text' } })
  let reasoningPart: OpenPart | null = null
  const calls: AssembledCallAcc[] = []
  let lastUsage: Partial<UsageSnapshot> | null = null
  let responseText = ''
  let responseReasoning = ''
  try {
    for await (const event of stream ?? []) {
      if (signal.aborted) break
      if (event.type === 'text.delta') {
        responseText += event.delta
        deps.publish({ ...deps.envelope(turnId), type: 'message.delta', payload: { messageId: textPart.messageId, part: 'text', text: event.delta } })
      } else if (event.type === 'reasoning.delta') {
        responseReasoning += event.delta
        if (reasoningPart === null) {
          reasoningPart = { messageId: deps.allocateMessageId(), part: 'reasoning', startedAtMs: deps.clock.now() }
          deps.publish({ ...deps.envelope(turnId), type: 'message.started', payload: { messageId: reasoningPart.messageId, part: 'reasoning' } })
        }
        deps.publish({ ...deps.envelope(turnId), type: 'message.delta', payload: { messageId: reasoningPart.messageId, part: 'reasoning', text: event.delta } })
      } else if (event.type === 'tool_call.begin') {
        calls.push({ callId: event.callId, name: event.name, argumentsText: '', ended: false })
      } else if (event.type === 'tool_call.delta') {
        const call = calls.find((candidate) => candidate.callId === event.callId)
        if (call !== undefined) call.argumentsText += event.argumentsDelta
      } else if (event.type === 'tool_call.end') {
        const call = calls.find((candidate) => candidate.callId === event.callId)
        if (call !== undefined) call.ended = true
      } else if (event.type === 'usage') {
        // C2〔2026-12-04 补〕: the vendor breakdown rides along (S-06 R19).
        lastUsage = {
          inputTokens: event.usage.inputTokens,
          outputTokens: event.usage.outputTokens,
          ...(event.usage.cachedInputTokens !== undefined ? { cachedInputTokens: event.usage.cachedInputTokens } : {}),
          ...(event.usage.reasoningTokens !== undefined ? { reasoningTokens: event.usage.reasoningTokens } : {}),
        }
      }
    }
  } catch (error) {
    Object.assign(failure, classifyStreamError(error, signal))
  }
  if (signal.aborted) {
    // R17: user cancel / wall-clock abort — nothing is appended, no terminal
    // tool frames; the driving loop settles the turn (`upstreamFailure` is
    // always null here: the catch only records it when not aborted — a cancel
    // is never retried, R35).
    return { hasToolCalls: false, limitTripped: false, upstreamFailure: null, overflow: false, retryable: false }
  }
  const { upstreamFailure, overflow, retryable } = failure
  if (upstreamFailure !== null) {
    // R28 (E22–E24): keep what the step already committed. A call is
    // committed once its `tool_call.end` arrived; the step enters history
    // exactly as a successful step would, every committed call gets a
    // synthetic `UPSTREAM_INTERRUPTED` frame plus its paired error result,
    // and calls still streaming their arguments are dropped entirely. With
    // R35 the driving loop may retry a retryable failure from this retained
    // anchor (the step is the last thing the model sees, so it can re-issue
    // the calls); a non-retryable one or an exhausted budget still fails the
    // turn (R28c/R11) and the NEXT turn continues from the step without
    // dangling tool calls.
    const committed = calls.filter((call) => call.ended)
    if (committed.length > 0) {
      appendStepToHistory(deps.history, responseReasoning, responseText, committed)
      for (const call of committed) {
        publishToolCallFrame(deps, turnId, {
          type: 'tool.call.failed',
          payload: {
            callId: call.callId,
            tool: call.name,
            // Never judged (S-03) and the registry catalog here carries no
            // capability, so `effect` uses the same benign placeholder as the
            // unknown-tool failure frame in tools/runner.ts; tool name as target.
            effect: 'read',
            target: call.name,
            durationMs: 0,
            error: { code: 'UPSTREAM_INTERRUPTED', message: UPSTREAM_INTERRUPTED_MESSAGE },
          },
        })
        deps.history.push({
          role: 'tool',
          content: [{
            type: 'tool_result',
            callId: call.callId,
            content: [{ type: 'text', text: UPSTREAM_INTERRUPTED_MESSAGE }],
            isError: true,
          }],
        })
      }
    }
    return { hasToolCalls: false, limitTripped: false, upstreamFailure, overflow, retryable }
  }

  const settledAt = deps.clock.now()
  deps.publish({
    ...deps.envelope(turnId),
    type: 'message.completed',
    payload: { messageId: textPart.messageId, part: 'text', durationMs: Math.max(0, settledAt - textPart.startedAtMs) },
  })
  if (reasoningPart !== null) {
    deps.publish({
      ...deps.envelope(turnId),
      type: 'message.completed',
      payload: { messageId: reasoningPart.messageId, part: 'reasoning', durationMs: Math.max(0, settledAt - reasoningPart.startedAtMs) },
    })
  }
  const roundUsage = usageUpdated({
    upstream: lastUsage ?? undefined,
    requestText: requestTextOf(request),
    responseText,
    contextWindow: model.contextWindow,
  })
  const sessionUsage = deps.addSessionUsage(roundUsage)
  active.turnUsage = sumUsage([active.turnUsage, roundUsage])
  deps.publish({
    ...deps.envelope(turnId),
    type: 'usage.updated',
    payload: {
      inputTokens: sessionUsage.inputTokens,
      outputTokens: sessionUsage.outputTokens,
      contextWindow: model.contextWindow,
      // C2〔2026-12-04 补〕: the S-06 R19 breakdown stays attached when reported.
      ...(sessionUsage.cachedInputTokens !== undefined ? { cachedInputTokens: sessionUsage.cachedInputTokens } : {}),
      ...(sessionUsage.reasoningTokens !== undefined ? { reasoningTokens: sessionUsage.reasoningTokens } : {}),
    },
  })
  if (calls.length === 0) {
    appendStepToHistory(deps.history, responseReasoning, responseText, calls)
    return { hasToolCalls: false, limitTripped: false, upstreamFailure: null, overflow: false, retryable: false }
  }
  active.toolRounds += 1
  const limitTripped = active.toolRounds > deps.maxToolRounds
  if (limitTripped) {
    // R9〔2026-12-13 补 · 代码审查〕: the tripping calls are not judged, not
    // executed, and stay OUT of the history — the step enters as a final
    // text step, the same shape `historyFromState` rebuilds from the log
    // (no `tool.call.*` frame exists for these calls, E11), so the next
    // turn never carries a `tool_call` without its result.
    appendStepToHistory(deps.history, '', responseText, [])
    return { hasToolCalls: true, limitTripped, upstreamFailure: null, overflow: false, retryable: false }
  }
  appendStepToHistory(deps.history, responseReasoning, responseText, calls)
  // R38〔2026-12-04 补〕: the step's calls go through the scheduler —
  // consecutive read-only/safe calls in parallel (max 4), the rest serial in
  // call order; results are backfilled in call order either way.
  await executeStepCalls({
    calls,
    signal,
    runner: deps.runner,
    emit: (draft: ToolCallEvent) => publishToolCallFrame(deps, turnId, draft),
    recordExecutedCall: deps.recordExecutedCall,
    ...(deps.todoReminder !== undefined ? { todoReminder: deps.todoReminder } : {}),
    history: deps.history,
  })
  return { hasToolCalls: true, limitTripped: false, upstreamFailure: null, overflow: false, retryable: false }
}

function publishToolCallFrame(deps: RoundDeps, turnId: string, draft: ToolCallEvent): void {
  // R36〔2026-12-03 补〕: the wall clock freezes while a question parks the turn
  // (waiting for a user is not model time) and resumes on the call's settle.
  if (draft.type === 'question.asked') deps.pauseWallClock()
  else if (draft.type === 'tool.call.completed' || draft.type === 'tool.call.failed') {
    deps.resumeWallClock()
  }
  if (draft.type === 'approval.requested') deps.setSessionStatus('awaiting-approval')
  else if (draft.type === 'approval.resolved') deps.setSessionStatus('running')
  // Payload correlates with the literal type; TS cannot express it (as runner.ts).
  deps.publish({ ...deps.envelope(turnId), type: draft.type, payload: draft.payload } as TurnFrame)
}

/** Request assembly (R4): history + registry directory, headed by the system
 * message the per-round provider supplies (宿主接线卡: S-08 R6 skills and
 * S-09 R7 memory, re-read every round), plus the turn's reasoning effort
 * (R36〔2026-12-04 补〕: `resolveReasoning` adds nothing when unset) and the
 * R40〔2026-12-04 补〕 chat facts — the model override's `compat` rules ride
 * every request when non-empty, and the effort falls back to the model
 * default when the session carries none. No provider AND no facts resolver
 * → stays synchronous — the E4/E6 frame timing depends on start() reaching
 * `chat.stream` unyielded. */
function assembleRequest(deps: RoundDeps): ChatRequest | Promise<ChatRequest> {
  const base = (facts: TurnChatFacts | null): ChatRequest => ({
    ...(facts !== null && facts.compat.length > 0 ? { compat: [...facts.compat] } : {}),
    ...resolveReasoning(deps.reasoningEffort ?? (facts?.reasoningEffort ?? null)),
    messages: requestMessagesOf(deps.history),
    ...(deps.tools.length > 0 ? { tools: deps.tools.map((tool) => ({ ...tool })) } : {}),
  })
  if (deps.systemPrompt === undefined && deps.chatFacts === undefined) return base(null)
  return (async (): Promise<ChatRequest> => {
    const facts = deps.chatFacts === undefined ? null : ((await deps.chatFacts()) ?? null)
    const assembled = base(facts)
    const prompt = (await deps.systemPrompt?.()) ?? null
    if (prompt === null || prompt === '') return assembled
    const system: ChatMessage = { role: 'system', content: [{ type: 'text', text: prompt }] }
    return { ...assembled, messages: [system, ...assembled.messages] }
  })()
}

/**
 * 〔2026-12-30 补 · 安全审查, specs/turn R42 补〕request assembly strips the
 * `origin` provenance marker from user messages: anything sent to the model
 * provider is unaffected — the field never reaches the wire (the adapters'
 * field-by-field mapping could not carry it either; this keeps the request
 * clean by construction).
 */
function requestMessagesOf(history: readonly ChatMessage[]): ChatMessage[] {
  return history.map((message) => (message.role === 'user' && message.origin !== undefined ? { ...message, origin: undefined } : message))
}
