import type { McpToolAnnotations, McpToolUi } from '@infinia/v2-agent'

/**
 * The `tools/list` entry extras (S-07 R22/R33, 〔2026-12-10〕): the App
 * binding (`ui`) and the timeout hint, parsed from one raw listed tool. Split
 * out of `connection.ts` for the 500-line rule. Everything here reads the
 * raw JSON-RPC result, not the SDK-parsed tool: the SDK result schema strips
 * `annotations.timeoutHint`, and the values are untrusted upstream data
 * regardless — invalid shapes are dropped, never errors (R22).
 */

/** `true` when the value is a plain JSON object (not array/null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The annotations hints the listing carries: valid ones only (R11/R33). */
function annotationsOf(value: unknown): McpToolAnnotations | undefined {
  if (!isRecord(value)) return undefined
  const readOnlyHint =
    typeof value['readOnlyHint'] === 'boolean' ? value['readOnlyHint'] : undefined
  const timeoutHint =
    typeof value['timeoutHint'] === 'number' && Number.isFinite(value['timeoutHint']) && value['timeoutHint'] > 0
      ? value['timeoutHint']
      : undefined
  if (readOnlyHint === undefined && timeoutHint === undefined) return undefined
  return {
    ...(readOnlyHint === undefined ? {} : { readOnlyHint }),
    ...(timeoutHint === undefined ? {} : { timeoutHint }),
  }
}

/** The `visibility` items, kept only when all of them are 'model'/'app'. */
function visibilityOf(value: unknown): ('model' | 'app')[] | undefined {
  if (!Array.isArray(value)) return undefined
  if (value.some((item) => item !== 'model' && item !== 'app')) return undefined
  return value as ('model' | 'app')[]
}

/**
 * R22: the App binding of one listed tool — `undefined` when unbound. The
 * preferred `_meta.ui.resourceUri` wins whenever it is a string (valid or
 * not); otherwise the legacy `_meta["ui/resourceUri"]` key. A chosen
 * resourceUri that is not a `ui://` string means unbound, no error.
 */
function uiOf(meta: unknown): McpToolUi | undefined {
  if (!isRecord(meta)) return undefined
  const ui = isRecord(meta['ui']) ? meta['ui'] : undefined
  const preferred = ui?.['resourceUri']
  const resourceUri =
    typeof preferred === 'string'
      ? preferred
      : typeof meta['ui/resourceUri'] === 'string'
        ? (meta['ui/resourceUri'] as string)
        : undefined
  if (resourceUri === undefined || !resourceUri.startsWith('ui://')) return undefined
  const visibility = ui === undefined ? undefined : visibilityOf(ui['visibility'])
  return { resourceUri, ...(visibility === undefined ? {} : { visibility }) }
}

/** The listing extras of one raw `tools/list` entry: `{annotations?, ui?}`. */
export function listingExtrasOf(raw: unknown): {
  annotations?: McpToolAnnotations
  ui?: McpToolUi
} {
  if (!isRecord(raw)) return {}
  const annotations = annotationsOf(raw['annotations'])
  const ui = uiOf(raw['_meta'])
  return {
    ...(annotations === undefined ? {} : { annotations }),
    ...(ui === undefined ? {} : { ui }),
  }
}
