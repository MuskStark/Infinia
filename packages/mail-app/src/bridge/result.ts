import type { McpUiToolResultNotification } from '@modelcontextprotocol/ext-apps'

/** The MCP `CallToolResult` the host answers our `tools/call` with. */
export type CallToolResult = McpUiToolResultNotification['params']

export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; code: string; message: string }

export function firstText(result: CallToolResult): string | null {
  for (const block of result.content) {
    if (block.type === 'text') return block.text
  }
  return null
}

/**
 * The server's error answer: one text block of JSON `{code, message, details?}`,
 * or — the shape the built-in servers share with excel (specs/excel 错误码) —
 * `<CODE>: <English message>` with the details in `structuredContent`. Null
 * when the text is in neither shape.
 */
export function parseErrorJson(text: string): { code: string; message: string } | null {
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      const code = (parsed as Record<string, unknown>)['code']
      const message = (parsed as Record<string, unknown>)['message']
      if (typeof code === 'string' && typeof message === 'string') return { code, message }
    }
  } catch {
    // not the error JSON shape — fall through
  }
  return parseErrorCode(text)
}

/** A JSON-RPC error from the host carries `<CODE>: …` in its message (specs/excel R23). */
export function parseErrorCode(text: string): { code: string; message: string } | null {
  const match = /^([A-Z][A-Z0-9_]*):\s*([\s\S]*)$/.exec(text.trim())
  if (match === null) return null
  return { code: match[1] ?? '', message: match[2] ?? '' }
}

/** Success is JSON in the first text block (or structuredContent); an error is the JSON above. */
export function mapToolResult(result: CallToolResult): ToolResult {
  if (result.isError === true) {
    const text = firstText(result)
    const parsed = text === null ? null : parseErrorJson(text)
    if (parsed !== null) return { ok: false, code: parsed.code, message: parsed.message }
    // R41: never stringify an unknown object — the detail stays empty and the UI shows
    // the generic unknown-error text.
    return { ok: false, code: 'UNKNOWN', message: '' }
  }
  if (isRecord(result.structuredContent)) return { ok: true, data: result.structuredContent }
  const text = firstText(result)
  if (text !== null) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed)) return { ok: true, data: parsed }
    } catch {
      // not JSON — fall through to the empty data shape
    }
  }
  return { ok: true, data: {} }
}

export function mapCallFailure(error: unknown): ToolResult {
  const message = error instanceof Error ? error.message : String(error)
  const parsed = parseErrorCode(message)
  return { ok: false, code: parsed === null ? 'DENIED' : parsed.code, message: parsed === null ? '' : parsed.message }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
