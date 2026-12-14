import type { ChatEvent } from '@infinia/v2-protocol'

/**
 * Tool-call assembly (plan §3.8, spec S-02 R4 area, card R1.7): providers
 * stream tool calls as `tool_call.begin`/`tool_call.delta`/`tool_call.end`
 * (protocol chat port); this module folds such events back into complete
 * argument texts. The runner re-parses the text, so JSON errors surface as
 * the pipeline's `INVALID_INPUT` (S-02 R4/E7).
 */

/** Parse verdict for one assembled call. */
export type AssembledArguments =
  | { ok: true; input: unknown }
  | { ok: false; reason: string }

/**
 * One model tool call folded out of the stream, in first-appearance order.
 * Named `StreamToolCall` to stay distinct from the turn seam's
 * `AssembledToolCall` (the machine's already-parsed view, R1.4): this shape
 * keeps the raw text and the parse verdict so the runner can still walk an
 * unparsable call through the pipeline's `INVALID_INPUT` (S-02 R4/E7).
 */
export interface StreamToolCall {
  callId: string
  name: string
  /** Raw concatenated argument text, kept for diagnostics and re-parse. */
  argumentsText: string
  parse: AssembledArguments
}

interface Pending {
  callId: string
  name: string
  argumentsText: string
  ended: boolean
}

function parseArguments(text: string): AssembledArguments {
  let value: unknown
  try {
    value = JSON.parse(text) as unknown
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, reason: 'tool arguments must be a JSON object' }
  }
  return { ok: true, input: value }
}

/**
 * Folds every tool call carried by the stream events, in order. Non-tool
 * events are ignored; deltas for unknown call ids are dropped; a call whose
 * `tool_call.end` never arrives parses as a failure (provider bug).
 */
export function assembleToolCalls(events: readonly ChatEvent[]): StreamToolCall[] {
  const order: string[] = []
  const pending = new Map<string, Pending>()

  for (const event of events) {
    if (event.type === 'tool_call.begin') {
      if (pending.has(event.callId)) continue
      pending.set(event.callId, { callId: event.callId, name: event.name, argumentsText: '', ended: false })
      order.push(event.callId)
    } else if (event.type === 'tool_call.delta') {
      const call = pending.get(event.callId)
      if (call === undefined) continue
      call.argumentsText += event.argumentsDelta
    } else if (event.type === 'tool_call.end') {
      const call = pending.get(event.callId)
      if (call === undefined) continue
      call.ended = true
    }
  }

  const calls: StreamToolCall[] = []
  for (const callId of order) {
    const call = pending.get(callId)
    if (call === undefined) continue
    calls.push({
      callId: call.callId,
      name: call.name,
      argumentsText: call.argumentsText,
      parse: call.ended ? parseArguments(call.argumentsText) : { ok: false, reason: 'stream ended before tool_call.end' },
    })
  }
  return calls
}
