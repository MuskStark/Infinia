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

/** Parses the server's failure format `<CODE>: <message>`; null when the text does not match. */
export function parseErrorCode(text: string): { code: string; message: string } | null {
  const match = /^([A-Z][A-Z0-9_]*):\s*([\s\S]*)$/.exec(text.trim())
  if (match === null) return null
  return { code: match[1] ?? '', message: match[2] ?? '' }
}

/** Maps the MCP CallToolResult per the card: error → `<CODE>: <message>`, success → structuredContent / JSON text. */
export function mapToolResult(result: CallToolResult): ToolResult {
  if (result.isError === true) {
    const text = firstText(result)
    const parsed = text === null ? null : parseErrorCode(text)
    if (parsed === null) return { ok: false, code: 'SPLIT_FAILED', message: text ?? '' }
    return { ok: false, code: parsed.code, message: parsed.message }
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

/**
 * A JSON-RPC error from the host: the bridge forwards a route failure as
 * `-32000` with `<CODE>: tool call failed` (WORKSPACE_UNAVAILABLE, SESSION_NOT_FOUND, …) and
 * that code is kept; a denial or an unsupported method carries no code and maps to DENIED.
 */
export function mapCallFailure(error: unknown): ToolResult {
  const message = error instanceof Error ? error.message : String(error)
  const parsed = parseErrorCode(message)
  return { ok: false, code: parsed === null ? 'DENIED' : parsed.code, message }
}

/**
 * Infers which of our four tools a recorded tool-input/tool-result pair belongs to,
 * from the result shape first (has sheets → analyze), then from the unambiguous input shapes.
 */
export function inferTool(result: ToolResult | null, input: Record<string, unknown>): string | null {
  if (result !== null && result.ok) {
    if ('sheets' in result.data) return 'analyze'
    if ('fileCount' in result.data) return 'estimate'
    if ('outputDir' in result.data && 'files' in result.data) return 'split'
    if ('entries' in result.data) return 'browse'
  }
  if ('kind' in input) return 'browse'
  if ('path' in input && !('plan' in input)) return 'analyze'
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
