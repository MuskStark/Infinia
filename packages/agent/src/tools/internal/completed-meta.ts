import { isPlainJsonObject } from '../result.js'
import type { ToolResult } from '../types.js'

/**
 * The completed frame's `meta` step (S-07 R23, S-02 输出约定〔2026-12-10〕;
 * card R6.4 §1): the runner copies a successful tool's `meta` verbatim onto
 * `tool.call.completed.payload.meta`. The value is never trimmed or rewritten
 * — over the serialized cap it is dropped ENTIRELY — and it never reaches the
 * model's tool_result (`toToolResultPart` consumes `output` only).
 */

/** Serialized-length cap of a completed frame's `meta` (16 KiB, S-07 R23). */
export const COMPLETED_META_MAX_LENGTH = 16_384

/**
 * The `meta` the completed frame carries, or `undefined` when the key must be
 * absent: failed results, non-object values, and values whose
 * `JSON.stringify` length exceeds {@link COMPLETED_META_MAX_LENGTH}.
 */
export function completedMetaOf(result: ToolResult): Record<string, unknown> | undefined {
  if (!result.ok) return undefined
  const meta = result.meta
  if (meta === undefined || !isPlainJsonObject(meta)) return undefined
  const serialized = JSON.stringify(meta)
  if (serialized === undefined || serialized.length > COMPLETED_META_MAX_LENGTH) return undefined
  return meta
}
