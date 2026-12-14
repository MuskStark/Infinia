import type { ToolResultPart } from '@infinia/v2-protocol'

import { trimText } from '../context/index.js'
import type { ToolResult } from './types.js'

/**
 * Tool output conventions on the way into events and context (spec S-02 R10,
 * S-05 R12/R13; card R1.7): every string member of a successful output is
 * trimmed independently, except when the whole output is an image object
 * (`mediaType` + `contentBase64`), which passes verbatim and is presented to
 * the model as an image content block instead of text.
 */

/** `summary` is one English line of at most 120 characters (S-02 R9). */
export const SUMMARY_MAX_LENGTH = 120

/** R9: over the cap, cut to 117 characters and append an ellipsis. */
export function trimSummary(summary: string): string {
  if (summary.length <= SUMMARY_MAX_LENGTH) return summary
  return `${summary.slice(0, SUMMARY_MAX_LENGTH - 3)}...`
}

/**
 * S-05 R13: an output carrying both `mediaType` and `contentBase64` strings
 * is an embedded image (read-file's image shape). Only this whole-object
 * shape is recognized — nested lookalikes stay plain data.
 */
export function isImageOutput(output: unknown): boolean {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return false
  const record = output as Record<string, unknown>
  return typeof record.mediaType === 'string' && typeof record.contentBase64 === 'string'
}

/**
 * True for a non-null, non-array JSON object — the shape `ToolResult.meta`
 * and the MCP answers' `_meta` must have to be carried (S-07 R23).
 */
export function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Recursively trims every string of a JSON tree with the S-05 algorithm. */
function trimStrings(value: unknown, limitBytes?: number | undefined): unknown {
  if (typeof value === 'string') return trimText(value, limitBytes)
  if (Array.isArray(value)) return value.map((item) => trimStrings(item, limitBytes))
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [key, member] of Object.entries(value)) out[key] = trimStrings(member, limitBytes)
    return out
  }
  return value
}

/**
 * The output that enters `tool.call.completed` and the model's tool_result
 * (S-02 R10: both carry the identical, trimmed object). Image-shaped outputs
 * stay verbatim (S-05 R13: "事件 payload 保持原对象不变").
 * 〔2026-12-13 修订〕`limitBytes` is the policy's tool-output budget
 * (specs/context R12/R25); absent → the default threshold.
 */
export function trimToolOutput(output: unknown, limitBytes?: number | undefined): unknown {
  return isImageOutput(output) ? output : trimStrings(output, limitBytes)
}

/**
 * The tool message content fed back to the model on the next request. Text
 * results serialize the trimmed output as one JSON text part; image results
 * become a single image part with no text (S-05 R13) — except when the output
 * also carries a non-empty string `text` member (S-26 R10, the computer
 * observation): the model then gets `[text, image]`, the text member itself
 * rather than a JSON dump. Errors become one text part marked `isError` so
 * the model can recover (S-02 E12).
 */
export function toToolResultPart(callId: string, result: ToolResult): ToolResultPart {
  if (result.ok) {
    if (isImageOutput(result.output)) {
      const image = result.output as { mediaType: string; contentBase64: string; text?: unknown }
      const content: ToolResultPart['content'] = []
      if (typeof image.text === 'string' && image.text !== '') content.push({ type: 'text', text: image.text })
      content.push({ type: 'image', mediaType: image.mediaType, data: image.contentBase64 })
      return { type: 'tool_result', callId, isError: false, content }
    }
    return { type: 'tool_result', callId, isError: false, content: [{ type: 'text', text: JSON.stringify(result.output) }] }
  }
  return {
    type: 'tool_result',
    callId,
    isError: true,
    content: [{ type: 'text', text: `${result.error.code}: ${result.error.message}` }],
  }
}
