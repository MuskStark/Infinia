/// <reference types="node" />

import type {
  Event,
  ImagePart,
  JsonValue,
  TextPart,
} from '@infinia/v2-protocol'

import { errorMessage, parseArguments } from './frames.js'
import type { ToolResult } from '../tools/types.js'

/**
 * The seam between the turn loop (this card, R1.4) and tool execution
 * (R1.7 registry + runner, wired by R1.6). The machine assembles a finished
 * tool call from the model stream, hands it to a `ToolCallRunner`, and
 * backfills the returned result into the conversation. Frames the runner
 * produces along the way (S-02 `tool.call.*`, S-03 `approval.*`) are pushed
 * out through `emit` as they happen — the machine fills in the envelope
 * (`ts`, `sessionId`, `turnId`) and keys its running/awaiting-approval
 * status off `approval.requested` / `approval.resolved`.
 *
 * `ToolResult` is the S-02 domain type (`tools/types.ts`), imported — not
 * duplicated — so both sides of the seam speak one result language.
 */

/**
 * One assembled model tool call, ready to judge and execute. The turn
 * machine parses the streamed argument fragments; the R1.7 assembler's
 * raw-text variant (`tools/assemble.ts`) carries the same call before
 * parsing — R1.6 picks one canonical shape when wiring.
 */
export interface TurnToolCall {
  callId: string
  name: string
  /** Parsed arguments object from the streamed JSON fragments. */
  arguments: Record<string, JsonValue>
}

/**
 * The `tool.call.*` / `approval.*` payload-bearing events a runner emits,
 * plus `question.asked` (builtin.md §ask-user 〔2026-12-03 补〕): the ask-user
 * broker produces it on the runner's channel like the approval frames. The
 * machine leaves the session status `running` for it — a parked question is
 * carried by `SessionState.pendingQuestion`, not by the status machine.
 * `question.answered` never rides this seam: it enters the log through the
 * session service's `answerQuestion` append+publish path.
 */
export type ToolCallEvent =
  | { type: 'tool.call.created'; payload: Extract<Event, { type: 'tool.call.created' }>['payload'] }
  | { type: 'tool.call.running'; payload: Extract<Event, { type: 'tool.call.running' }>['payload'] }
  | { type: 'tool.call.completed'; payload: Extract<Event, { type: 'tool.call.completed' }>['payload'] }
  | { type: 'tool.call.failed'; payload: Extract<Event, { type: 'tool.call.failed' }>['payload'] }
  | { type: 'approval.requested'; payload: Extract<Event, { type: 'approval.requested' }>['payload'] }
  | { type: 'approval.resolved'; payload: Extract<Event, { type: 'approval.resolved' }>['payload'] }
  | { type: 'question.asked'; payload: Extract<Event, { type: 'question.asked' }>['payload'] }

/** What the runner may use while executing one call. */
export interface ToolCallRunContext {
  /** Aborts together with the turn (cancel or wall-clock limit, R10/R17). */
  signal: AbortSignal
  /**
   * Publish a frame the moment it happens. After the signal has aborted the
   * runner must not emit terminal `tool.call.*` frames any more (R17); an
   * unresolved approval is settled as `{deny, by:'cancel'}` and still emitted.
   */
  emit(event: ToolCallEvent): void
}

/** The outcome of one tool call: what gets backfilled to the model. */
export interface ToolCallOutcome {
  result: ToolResult
  /**
   * Explicit multimodal backfill content; when absent the machine derives a
   * single text part from `result` (S-05 owns image extraction for R1.7).
   */
  content?: (TextPart | ImagePart)[] | undefined
}

/** Executor seam implemented by R1.7; fakes drive the R1.4 tests. */
export interface ToolCallRunner {
  /**
   * Execute one assembled call. Resolve once the call has settled; a rejected
   * promise is converted by the machine into a failed tool result so the
   * round can continue. The promise must settle promptly once `signal` aborts.
   */
  run(call: TurnToolCall, context: ToolCallRunContext): Promise<ToolCallOutcome>
  /**
   * R38〔2026-12-04 补〕: the per-call scheduling judgment for the step's
   * read-only parallel groups. `true` when ALL of the following hold for this
   * input: the tool declares `concurrentSafe` (S-02), the judged capability is
   * non-mutating (`read`/`network`), and the sandbox/policy verdict is a plain
   * allow (no ask, no deny). The registry, sandbox and policy are runner-side
   * facts the machine never sees — hence judge, then execute, both here.
   * Absent or `false` → the call stays serial (absent = pre-R38 behavior).
   */
  judgeParallel?(call: TurnToolCall): boolean
}

/**
 * Parse-and-execute of one assembled model call (S-01 R7): unparseable
 * arguments fail the call without touching the runner; a runner rejection
 * becomes a failed tool result so the round continues. Extracted verbatim
 * from the machine so `machine.ts` stays under the 500-line gate.
 */
export async function executeToolCall(input: {
  runner: ToolCallRunner
  call: { callId: string; name: string; argumentsText: string }
  signal: AbortSignal
  /** The machine's frame publisher (fills in `ts`/`sessionId`/`turnId`). */
  emit(event: ToolCallEvent): void
}): Promise<ToolCallOutcome> {
  const parse = parseArguments(input.call.argumentsText)
  if (parse.error !== null) {
    return { result: { ok: false, error: { code: 'UPSTREAM_INVALID_RESPONSE', message: parse.error } } }
  }
  try {
    return await input.runner.run(
      { callId: input.call.callId, name: input.call.name, arguments: parse.arguments },
      { signal: input.signal, emit: input.emit },
    )
  } catch (error) {
    return { result: { ok: false, error: { code: 'TOOL_EXECUTION_FAILED', message: errorMessage(error) } } }
  }
}
