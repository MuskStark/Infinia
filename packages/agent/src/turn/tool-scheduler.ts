/// <reference types="node" />

import type { ChatMessage, JsonValue, TextPart } from '@infinia/v2-protocol'

import { parseArguments, toolResultPartOf } from './frames.js'
import { executeToolCall } from './tool-runner.js'
import type { ToolCallEvent, ToolCallOutcome, ToolCallRunner } from './tool-runner.js'
import type { AssembledCallAcc } from './types.js'

/**
 * One-step tool-call scheduling (S-01 R38〔2026-12-04 补〕, card 工具调度;
 * design reference: ZCode `loop/tool-calling-loop.md` §四「调度与执行」):
 * consecutive read-only / concurrency-safe / approval-free calls of one step
 * run concurrently through the SAME per-call runner entry (never a batch
 * bypass), everything else stays serial in call order. Frames publish as they
 * happen; the `tool` results are built in call order. Extracted from
 * `round.ts` so neither it nor `machine.ts` grows past the 500-line gate.
 */

/** R38: at most this many parallel-safe calls run at the same time. */
export const PARALLEL_MAX_CONCURRENCY = 4

/** The runner's CANCELLED code (S-02 R11), spelled here for the calls a
 * cancelled group never got to start. */
const CANCELLED_CODE = 'CANCELLED'

export interface StepCallDeps {
  /** The step's assembled calls, in model order. */
  calls: readonly AssembledCallAcc[]
  /** The turn's cancellation signal (R17: shared by every call). */
  signal: AbortSignal
  runner: ToolCallRunner
  /** The machine's frame publisher (fills in `ts`/`sessionId`/`turnId`). */
  emit(event: ToolCallEvent): void
  /** R31 streak record; consulted in call order as each segment starts. */
  recordExecutedCall(name: string, input: Record<string, JsonValue>): string | null
  /**
   * R39 stale-todo reminder check, consulted before each result is built
   * (latched once per turn). Absent → never appends and the timing of the
   * pre-R39 rounds is preserved exactly.
   */
  todoReminder?: (() => string | null | Promise<string | null>) | undefined
  /** The live working history; results are appended in call order. */
  history: ChatMessage[]
}

/** One judged call of the step: parse result, streak reminder, eligibility. */
interface PlannedCall {
  call: AssembledCallAcc
  /** Parsed arguments; null when unparseable (fails without the runner). */
  parsed: Record<string, JsonValue> | null
  /** R31 reminder captured when the call enters the streak. */
  reminder: string | null
  parallelSafe: boolean
}

/** Consecutive parallel-safe calls form a group; every other call is serial. */
type Segment = { kind: 'serial'; item: PlannedCall } | { kind: 'parallel'; items: PlannedCall[] }

/**
 * Executes one step's calls (R38): scan in call order, group consecutive
 * parallel-safe calls (max 4 concurrent), run everything else one at a time.
 * Serial calls keep the pre-R38 flow, except for the R17 abort: the step's
 * assistant message already carries every call, so a cancelled serial call
 * — and each call after it that never started — gets a cancelled result in
 * the working set. A parallel group backfills ALL of its settled results in
 * call order, cancelled ones included (the group is atomic: partial
 * backfill would leave dangling tool_calls). Either way the next turn's
 * request carries one result per tool_call: a provider refuses a missing
 * one, and the session could not continue until a restart rebuilt the
 * history from the log. No frame is published for these results (R17).
 */
export async function executeStepCalls(deps: StepCallDeps): Promise<void> {
  const settled = new Set<string>()
  let interrupted: AssembledCallAcc | null = null
  for (const segment of segmentsOf(deps)) {
    if (deps.signal.aborted) break
    if (segment.kind === 'serial') {
      if (await runSerialCall(deps, segment.item, settled)) interrupted = segment.item.call
      continue
    }
    await runParallelGroup(deps, segment.items)
    for (const item of segment.items) settled.add(item.call.callId)
  }
  for (const call of deps.calls) {
    if (settled.has(call.callId)) continue
    const running = call.callId === interrupted?.callId
    appendResult(deps.history, call.callId, cancelledOutcome(call, running), null, null)
  }
}

/** The S-02 R11 result of a call the cancel kept out of the history. */
function cancelledOutcome(call: AssembledCallAcc, running: boolean): ToolCallOutcome {
  const message = running
    ? `tool "${call.name}" was cancelled`
    : `tool "${call.name}" was cancelled before it started`
  return { result: { ok: false, error: { code: CANCELLED_CODE, message } } }
}

/** Plan (parse + judge) every call, then cut the step into segments. */
function segmentsOf(deps: StepCallDeps): Segment[] {
  const planned: PlannedCall[] = deps.calls.map((call) => {
    const parse = parseArguments(call.argumentsText)
    if (parse.error !== null) {
      return { call, parsed: null, reminder: null, parallelSafe: false }
    }
    const safe = deps.runner.judgeParallel?.({ callId: call.callId, name: call.name, arguments: parse.arguments }) === true
    return { call, parsed: parse.arguments, reminder: null, parallelSafe: safe }
  })
  const segments: Segment[] = []
  for (const item of planned) {
    const last = segments[segments.length - 1]
    if (item.parallelSafe && last !== undefined && last.kind === 'parallel') {
      last.items.push(item)
      continue
    }
    segments.push(item.parallelSafe ? { kind: 'parallel', items: [item] } : { kind: 'serial', item })
  }
  return segments
}

/**
 * The pre-R38 flow of a single call; true when the cancel interrupted it
 * mid-run (R17: its own outcome stays out — no frame, no reminder — and
 * `settled` stays without it, so executeStepCalls pairs it).
 */
async function runSerialCall(deps: StepCallDeps, item: PlannedCall, settled: Set<string>): Promise<boolean> {
  const reminder = item.parsed === null ? null : deps.recordExecutedCall(item.call.name, item.parsed)
  const outcome = await executeToolCall({ runner: deps.runner, call: item.call, signal: deps.signal, emit: deps.emit })
  if (deps.signal.aborted) return true
  const stale = await staleReminderOf(deps)
  appendResult(deps.history, item.call.callId, outcome, reminder, stale)
  settled.add(item.call.callId)
  return false
}

/**
 * Runs one parallel group: reminders are recorded in call order before the
 * launch (the streak counts model order, not settle order), each call goes
 * through the runner's per-call entry concurrently (max 4), and the results —
 * cancelled ones included — are backfilled in call order afterwards.
 */
async function runParallelGroup(deps: StepCallDeps, items: PlannedCall[]): Promise<void> {
  for (const item of items) {
    if (item.parsed !== null) item.reminder = deps.recordExecutedCall(item.call.name, item.parsed)
  }
  const outcomes = await runWithPool(items, deps)
  for (const [index, item] of items.entries()) {
    const stale = await staleReminderOf(deps)
    appendResult(deps.history, item.call.callId, outcomes[index] ?? crashedOutcome(), item.reminder, stale)
  }
}

/** Fixed-lane pool: at most {@link PARALLEL_MAX_CONCURRENCY} calls in flight. */
async function runWithPool(items: PlannedCall[], deps: StepCallDeps): Promise<ToolCallOutcome[]> {
  const outcomes: ToolCallOutcome[] = new Array<ToolCallOutcome>(items.length)
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor
      cursor += 1
      const item = items[index]
      if (item === undefined) return
      if (deps.signal.aborted) {
        // R38: never started — settle as a cancelled placeholder.
        outcomes[index] = {
          result: { ok: false, error: { code: CANCELLED_CODE, message: `tool "${item.call.name}" was cancelled before it started` } },
        }
        continue
      }
      outcomes[index] = await executeToolCall({ runner: deps.runner, call: item.call, signal: deps.signal, emit: deps.emit })
    }
  }
  const lanes = Math.min(PARALLEL_MAX_CONCURRENCY, items.length)
  await Promise.all(Array.from({ length: lanes }, () => worker()))
  return outcomes
}

/** Guard against a lane that somehow left no outcome (never observed). */
function crashedOutcome(): ToolCallOutcome {
  return { result: { ok: false, error: { code: CANCELLED_CODE, message: 'tool call did not settle' } } }
}

/** The R39 check runs only when wired — the absent path adds no await. */
async function staleReminderOf(deps: StepCallDeps): Promise<string | null> {
  if (deps.todoReminder === undefined) return null
  return await deps.todoReminder()
}

/** The `tool` history message: result part plus R31/R39 reminder text blocks. */
function appendResult(
  history: ChatMessage[],
  callId: string,
  outcome: ToolCallOutcome,
  reminder: string | null,
  stale: string | null,
): void {
  const part = toolResultPartOf(callId, outcome)
  const extras: TextPart[] = []
  if (reminder !== null) extras.push({ type: 'text', text: reminder })
  if (stale !== null) extras.push({ type: 'text', text: stale })
  history.push({
    role: 'tool',
    content: [extras.length === 0 ? part : { ...part, content: [...part.content, ...extras] }],
  })
}
