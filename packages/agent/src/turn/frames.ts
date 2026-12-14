import type { ChatMessage, ChatRequest, Event, JsonValue, ReasoningPart, TextPart, ToolCallPart, ToolResultPart } from '@infinia/v2-protocol'

import type { ToolCallOutcome } from './tool-runner.js'

/** Distributive `Omit` so the frame union stays discriminable. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * A spec frame (§3.3 envelope: `ts`, `sessionId`, `turnId`, `type`, `payload`)
 * minus `seq`: the caller (R1.6) appends the frame to the session log and the
 * log assigns the monotonic `seq`. Timestamps come from the injected `Clock`.
 */
export type TurnFrame = DistributiveOmit<Event, 'seq'>

/** Splits streamed argument text into a JSON-object record or a reason. */
export function parseArguments(
  raw: string,
): { arguments: Record<string, JsonValue>; error: string | null } {
  const text = raw.trim()
  if (text.length === 0) return { arguments: {}, error: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    return { arguments: {}, error: 'tool arguments are not valid JSON' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { arguments: {}, error: 'tool arguments are not a JSON object' }
  }
  return { arguments: parsed as Record<string, JsonValue>, error: null }
}

/** Derives the `tool_result` content part backfilled to the model. */
export function toolResultPartOf(callId: string, outcome: ToolCallOutcome): ToolResultPart {
  if (outcome.content !== undefined) {
    return { type: 'tool_result', callId, content: outcome.content, isError: !outcome.result.ok }
  }
  if (outcome.result.ok) {
    const text = typeof outcome.result.output === 'string'
      ? outcome.result.output
      : JSON.stringify(outcome.result.output ?? null)
    return { type: 'tool_result', callId, content: [{ type: 'text', text }], isError: false }
  }
  return {
    type: 'tool_result',
    callId,
    content: [{ type: 'text', text: outcome.result.error.message }],
    isError: true,
  }
}

/** Flattens a request to text for token estimation when upstream stays silent. */
export function requestTextOf(request: ChatRequest): string {
  let text = ''
  for (const message of request.messages) {
    for (const part of message.content) {
      if (part.type === 'text' || part.type === 'tool_result') {
        for (const piece of part.type === 'text' ? [part] : part.content) {
          if (piece.type === 'text') text += `${piece.text}\n`
        }
      } else if (part.type === 'tool_call') {
        text += `${JSON.stringify(part.arguments)}\n`
      }
    }
  }
  return text
}

/** Message string of an unknown error value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The assistant history message of one finished model round (S-01 R4a), in
 * the same shape `historyFromState` rebuilds from the folded log (S-06 R15):
 * the step's reasoning first — only when the step carries tool calls, since
 * a final step's reasoning is not representable and stays out — then the
 * response text (if non-empty), then every tool call with its parsed
 * arguments. `null` when the round produced neither text nor calls — nothing
 * enters the history.
 */
export function assistantMessageOf(
  reasoningText: string,
  responseText: string,
  calls: readonly { callId: string; name: string; argumentsText: string }[],
): ChatMessage | null {
  const content: (ReasoningPart | TextPart | ToolCallPart)[] = []
  if (reasoningText.length > 0 && calls.length > 0) {
    content.push({ type: 'reasoning', text: reasoningText })
  }
  if (responseText.length > 0) content.push({ type: 'text', text: responseText })
  for (const call of calls) {
    const parse = parseArguments(call.argumentsText)
    content.push({ type: 'tool_call', callId: call.callId, name: call.name, arguments: parse.arguments })
  }
  if (content.length === 0) return null
  return { role: 'assistant', content }
}

/**
 * Appends the finished model round's assistant message to the turn machine's
 * working history (S-01 R4a 补, S-06 R15/E29): live rounds must record the
 * same shape a recovery/fork rebuilds via `historyFromState`, so the second
 * model request of a live turn equals the request a recovered session sends.
 */
export function appendStepToHistory(
  history: ChatMessage[],
  reasoningText: string,
  responseText: string,
  calls: readonly { callId: string; name: string; argumentsText: string }[],
): void {
  const assistant = assistantMessageOf(reasoningText, responseText, calls)
  if (assistant !== null) history.push(assistant)
}
