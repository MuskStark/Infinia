/*
 * R27 tool-result rebuild (specs/mcp R27, card R6.7 §2): the notification the
 * host sends after the handshake is rebuilt from the call's `output` and
 * `meta` — an array output is the content itself, anything else becomes
 * `structuredContent` plus one text block of its JSON.
 */
import type { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge'

type ToolResultParams = Parameters<AppBridge['sendToolResult']>[0]

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function toolResultParams(output: unknown, meta: unknown): ToolResultParams {
  const params: ToolResultParams = Array.isArray(output)
    ? // Output content blocks arrive as JSON values from the route.
      ({ content: output, isError: false } as ToolResultParams)
    : isPlainObject(output) || typeof output === 'string' || typeof output === 'number' || typeof output === 'boolean'
      ? ({ content: [{ type: 'text', text: JSON.stringify(output) }], structuredContent: output, isError: false } as ToolResultParams)
      : ({ content: [], isError: false } as ToolResultParams)
  if (isPlainObject(meta)) params._meta = meta
  return params
}
