/**
 * DeepSeek empty-field fill (S-06 R15/E28). Vendor rule observed on DeepSeek
 * 2026-12-04 (pi-ai applies the same `""` rule): once ONE assistant message in
 * a request carries a non-empty `reasoning_content`, the thinking mode is on
 * and EVERY assistant message with `tool_calls` must carry the field too — a
 * request that omits it is answered with HTTP 400 ("The `reasoning_content`
 * in the thinking mode must be passed back to the API"). Replayed history
 * steps that streamed no reasoning get the field filled with the empty
 * string. Pure helper over the serialized request body; the caller
 * (`toAiSdkFetch`) applies it on the openai-compatible transport only — never
 * for other provider types. R21 exposes the same fill as the selectable
 * `reasoning_content_empty_on_tool_calls` compat rule (the automatic
 * behaviour stays).
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Core of the fill over an already-parsed body object: fills
 * `reasoning_content: ""` on assistant tool-call messages when another
 * assistant message carries non-empty reasoning. Mutates the message array
 * in place and returns whether anything changed.
 */
export function fillEmptyReasoningContentParsed(parsed: Record<string, unknown>): boolean {
  const messages = parsed['messages']
  if (!Array.isArray(messages)) return false
  const anyReasoning = messages.some(
    (message) =>
      isRecord(message) &&
      message['role'] === 'assistant' &&
      typeof message['reasoning_content'] === 'string' &&
      message['reasoning_content'] !== '',
  )
  if (!anyReasoning) return false
  let changed = false
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (
      isRecord(message) &&
      message['role'] === 'assistant' &&
      Array.isArray(message['tool_calls']) &&
      message['tool_calls'].length > 0 &&
      !('reasoning_content' in message)
    ) {
      changed = true
      messages[index] = { ...message, reasoning_content: '' }
    }
  }
  return changed
}

/**
 * Fill `reasoning_content: ""` on assistant tool-call messages when another
 * assistant message carries non-empty reasoning. Returns the original string
 * untouched when the body is not JSON or nothing needs filling.
 */
export function fillEmptyReasoningContent(body: string): string {
  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    return body
  }
  if (!isRecord(parsed) || !fillEmptyReasoningContentParsed(parsed)) return body
  return JSON.stringify(parsed)
}
