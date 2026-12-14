/*
 * App binding recognition (specs/mcp R22/R24, card R6.7 §2): a completed
 * `tool.call` step is App-bound only when its carried `meta` (S-07 R23) is a
 * plain object with `meta.ui.resourceUri` being a `ui://` string and the tool
 * name follows the projection grammar. Everything else — failed calls, steps
 * without meta, non-`mcp__` tools, malformed values — binds to nothing.
 */
import type { ActivityStep } from '@infinia/v2-client'

/** Grammar of a projected MCP tool name; capture 1 is the serverId (R10). */
export const MCP_TOOL_NAME_PATTERN = /^mcp__([a-z0-9-]{1,64})__[a-z0-9_-]{1,64}$/

/** The (serverId, resourceUri) pair a bound step carries. */
export interface AppBinding {
  readonly serverId: string
  readonly resourceUri: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function appBindingOf(step: Pick<ActivityStep, 'status' | 'tool' | 'meta'>): AppBinding | null {
  if (step.status !== 'completed') return null
  if (!isPlainObject(step.meta)) return null
  const ui = step.meta.ui
  if (!isPlainObject(ui)) return null
  const resourceUri = ui.resourceUri
  if (typeof resourceUri !== 'string' || !resourceUri.startsWith('ui://')) return null
  const match = MCP_TOOL_NAME_PATTERN.exec(step.tool)
  if (match === null) return null
  return { serverId: match[1] ?? '', resourceUri }
}
