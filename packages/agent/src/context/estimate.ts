import type { ChatMessage, ChatTool } from '@infinia/v2-protocol'

import { messagesToText } from './message-text.js'

/**
 * Token estimation (S-05 R1/R2): a conservative, model-agnostic character
 * heuristic. Text is split into consecutive CJK and non-CJK segments by
 * Unicode code point; CJK segments cost 2 tokens per code point, non-CJK
 * segments cost 1 token per 4 code points (each segment rounds up). Pure:
 * same input, same output; no catalog, no requests, no caching.
 */

/** CJK code point ranges (S-05 R1). Inclusive bounds. */
const CJK_RANGES: readonly (readonly [number, number])[] = [
  [0x2e80, 0x9fff],
  [0xf900, 0xfaff],
  [0xff00, 0xffef],
  [0x20000, 0x2a6df],
  [0x2a700, 0x2ebef],
]

const CJK_TOKENS_PER_CODE_POINT = 2
const CODE_POINTS_PER_TOKEN = 4

export function isCjkCodePoint(codePoint: number): boolean {
  for (const [low, high] of CJK_RANGES) {
    if (codePoint >= low && codePoint <= high) return true
  }
  return false
}

function segmentTokens(cjk: boolean, codePoints: number): number {
  return cjk ? codePoints * CJK_TOKENS_PER_CODE_POINT : Math.ceil(codePoints / CODE_POINTS_PER_TOKEN)
}

export function estimateTokens(text: string): number {
  let total = 0
  let segmentCjk = false
  let segmentCodePoints = 0
  let started = false
  for (const character of text) {
    const codePoint = character.codePointAt(0)
    if (codePoint === undefined) continue
    const cjk = isCjkCodePoint(codePoint)
    if (started && cjk !== segmentCjk) {
      total += segmentTokens(segmentCjk, segmentCodePoints)
      segmentCodePoints = 0
    }
    started = true
    segmentCjk = cjk
    segmentCodePoints += 1
  }
  if (started) total += segmentTokens(segmentCjk, segmentCodePoints)
  return total
}

/** Inputs to the R5 checkpoint estimate: everything the next request carries. */
export interface ContextEstimateInput {
  systemPrompt?: string
  tools?: readonly ChatTool[]
  messages: readonly ChatMessage[]
}

function toolsToText(tools: readonly ChatTool[]): string {
  return tools
    .map((tool) => `${tool.name}\n${tool.description}\n${JSON.stringify(tool.parameters)}`)
    .join('\n')
}

/**
 * R5 checkpoint estimate: the system prompt, the tool definitions and every
 * working-set message joined into one text, then run through R1. Callers
 * evaluate this before each model request.
 */
export function estimateContext(input: ContextEstimateInput): number {
  const parts: string[] = []
  if (input.systemPrompt !== undefined && input.systemPrompt !== '') {
    parts.push(input.systemPrompt)
  }
  if (input.tools !== undefined && input.tools.length > 0) {
    parts.push(toolsToText(input.tools))
  }
  parts.push(messagesToText(input.messages))
  return estimateTokens(parts.join('\n'))
}
