import type { ChatMessage, ChatTool, ToolResultPart } from '@infinia/v2-protocol'

import { estimateContext } from './estimate.js'

/**
 * Tool-result microcompact (S-05 R23, 〔2026-12-04 补〕; design reference:
 * ZCode `docs/design/v2/compact/README.md` §1.5 and `compact/plan.md` M4
 * `token_pressure`): clear old, oversized tool results in the working set
 * before a full summary compaction is paid for. Pure projection over the
 * messages — nothing is deleted from the session log, the pairing between a
 * `tool_call` and its `tool_result` stays intact, and the last
 * {@link MICROCOMPACT_PROTECTED_STEPS} model steps are never touched.
 */

/** R23: results of the most recent N tool-calling assistant steps are protected. */
export const MICROCOMPACT_PROTECTED_STEPS = 2
/** R23: a tool message is a candidate only above this many content bytes. */
export const MICROCOMPACT_MIN_BYTES = 2_000
/** R23: stop clearing once the estimate drops to this share of the pre-clear estimate. */
export const MICROCOMPACT_TARGET_RATIO = 0.5
/** R23: preview length (code points) of the placeholder, and its fixed wording. */
const PREVIEW_CODE_POINTS = 80

export interface MicrocompactOptions {
  /** Tool definitions — part of the R5 estimate, passed through unchanged. */
  tools?: readonly ChatTool[]
  /** How many of the most recent tool-calling assistant steps stay untouched. */
  protectedSteps?: number
  /** Minimum content bytes for a tool message to be a candidate. */
  minBytes?: number
  /** Stop ratio applied to the pre-clear estimate. */
  targetRatio?: number
}

export interface MicrocompactResult {
  /** The projected working set (same order, untouched messages keep their references). */
  messages: ChatMessage[]
  /** How many tool messages were replaced by placeholders. */
  cleared: number
  /** R24: marks this projection as a microcompact — not a full compaction boundary. */
  kind: 'micro'
}

const encoder = new TextEncoder()

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength
}

/** callId → tool name index over the working set (same shape as the adapter's lookup). */
function toolNamesOf(messages: readonly ChatMessage[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const part of message.content) {
      if (part.type === 'tool_call') names.set(part.callId, part.name)
    }
  }
  return names
}

/**
 * R23(a): the callIds issued by the most recent `protectedSteps` assistant
 * messages that carry tool calls. With fewer such steps in the history every
 * result is protected — age cannot be established confidently.
 */
function protectedCallIds(messages: readonly ChatMessage[], protectedSteps: number): Set<string> {
  const ids = new Set<string>()
  let remaining = protectedSteps
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'assistant') continue
    const calls = message.content.filter((part) => part.type === 'tool_call')
    if (calls.length === 0) continue
    if (remaining === 0) break
    remaining -= 1
    for (const call of calls) ids.add(call.callId)
  }
  return ids
}

function contentBytes(part: ToolResultPart): number {
  let total = 0
  for (const content of part.content) {
    total += content.type === 'text' ? utf8ByteLength(content.text) : content.data.length
  }
  return total
}

function messageBytes(message: ChatMessage): number {
  let total = 0
  for (const part of message.content) {
    if (part.type === 'tool_result') total += contentBytes(part)
  }
  return total
}

/** R23: the single-line preview — newlines folded, first 80 code points, `…` when truncated. */
function previewOf(part: ToolResultPart): string {
  const texts = part.content.filter((content) => content.type === 'text').map((content) => content.text)
  const singleLine = texts.join('\n').replace(/\r\n|\r|\n/g, ' ')
  const codePoints = Array.from(singleLine)
  if (codePoints.length === 0) return ''
  const truncated = codePoints.length > PREVIEW_CODE_POINTS
  const preview = codePoints.slice(0, PREVIEW_CODE_POINTS).join('')
  return truncated ? `${preview}…` : preview
}

function clearedTextOf(part: ToolResultPart, toolName: string): string {
  const segments = [`tool result cleared: ${toolName === '' ? 'unknown' : toolName}`]
  const preview = previewOf(part)
  if (preview !== '') segments.push(preview)
  segments.push(`(${contentBytes(part)} bytes)`)
  return `[${segments.join(' ')}; rerun the tool if you need it again]`
}

/** R23: replace every tool_result content with one placeholder text part; ids and flags survive. */
function clearMessage(message: ChatMessage, names: Map<string, string>): ChatMessage {
  if (message.role !== 'tool') return message
  return {
    role: message.role,
    content: message.content.map((part) => {
      if (part.type !== 'tool_result') return part
      return {
        type: part.type,
        callId: part.callId,
        content: [{ type: 'text', text: clearedTextOf(part, names.get(part.callId) ?? 'unknown') }],
        isError: part.isError,
      }
    }),
  }
}

/**
 * R23: project the working set with old oversized tool results replaced by
 * placeholders. Candidates are `tool` messages outside the recent-steps
 * protection window whose content exceeds `minBytes`; they are cleared
 * oldest first until the R5 estimate reaches `targetRatio` of the
 * pre-clear estimate or no candidates remain. Pure: the input array and its
 * untouched messages are never modified.
 */
export function microcompactToolResults(
  messages: readonly ChatMessage[],
  options: MicrocompactOptions = {},
): MicrocompactResult {
  const protectedSteps = options.protectedSteps ?? MICROCOMPACT_PROTECTED_STEPS
  const minBytes = options.minBytes ?? MICROCOMPACT_MIN_BYTES
  const targetRatio = options.targetRatio ?? MICROCOMPACT_TARGET_RATIO

  const protectedIds = protectedCallIds(messages, protectedSteps)
  const names = toolNamesOf(messages)
  const estimateOf = (input: readonly ChatMessage[]): number =>
    options.tools === undefined
      ? estimateContext({ messages: input })
      : estimateContext({ tools: options.tools, messages: input })

  const candidates: number[] = []
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (message === undefined || message.role !== 'tool') continue
    if (message.content.some((part) => part.type === 'tool_result' && protectedIds.has(part.callId))) continue
    if (messageBytes(message) <= minBytes) continue
    candidates.push(index)
  }

  const projected = [...messages]
  let cleared = 0
  if (candidates.length > 0) {
    const preEstimate = estimateOf(projected)
    const target = preEstimate * targetRatio
    for (const index of candidates) {
      const message = projected[index]
      if (message === undefined) continue
      projected[index] = clearMessage(message, names)
      cleared += 1
      if (estimateOf(projected) <= target) break
    }
  }
  return { messages: projected, cleared, kind: 'micro' }
}
