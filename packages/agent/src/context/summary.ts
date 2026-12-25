import type { ChatMessage, ChatRequest } from '@infinia/v2-protocol'

import { RETAINED_MESSAGE_COUNT } from './budget.js'
import { messageToText } from './message-text.js'
import { trimText } from './trim.js'

/**
 * Summary request construction and format checking (S-05 R6–R8): the fixed
 * English instruction sent to the model, the R7 four-section markdown format,
 * and how a successful summary re-enters the working set.
 */

/** R8: fixed prefix of the injected summary message. */
export const SUMMARY_PREFIX = 'Session summary of earlier context:'

const REQUIRED_SECTIONS = ['Goal', 'Decisions', 'Facts', 'Open items'] as const

const SUMMARY_INSTRUCTION = [
  'Summarize the earlier conversation excerpts listed below.',
  '',
  'Reply with markdown that has exactly four sections, in this order:',
  '## Goal',
  '## Decisions',
  '## Facts',
  '## Open items',
  '',
  'Each section must be a bullet list; write (none) when a section has no content.',
  'Keep the whole summary under 400 words.',
].join('\n')

/**
 * R6: the summary request — a single user message (fixed instruction plus the
 * folded messages listed one by one) and no tools at all.
 */
export function buildSummaryRequest(folded: readonly ChatMessage[]): ChatRequest {
  const listing = folded
    .map((message, index) => `[${index + 1}] ${message.role}: ${messageToText(message)}`)
    .join('\n')
  return {
    messages: [
      {
        role: 'user',
        content: [{ type: 'text', text: `${SUMMARY_INSTRUCTION}\n\n${listing}\n` }],
      },
    ],
  }
}

/**
 * R7: markdown with exactly four H2 sections in the order Goal, Decisions,
 * Facts, Open items; every section body is a bullet list, or the single line
 * `(none)`.
 */
export function isWellFormedSummary(text: string): boolean {
  const sections: string[][] = [[]]
  let open = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading !== null) {
      const title = heading[1]?.trim() ?? ''
      const expected = REQUIRED_SECTIONS[sections.length - 1]
      if (title !== expected) return false
      sections.push([])
      open = true
      continue
    }
    if (line === '') continue
    if (!open) return false // content before the first heading
    sections[sections.length - 1]?.push(line)
  }
  if (sections.length - 1 !== REQUIRED_SECTIONS.length) return false
  return sections.slice(1).every(sectionBodyWellFormed)
}

function sectionBodyWellFormed(lines: readonly string[]): boolean {
  if (lines.length === 0) return false
  if (lines.length === 1 && lines[0] === '(none)') return true
  return lines.every((line) => line.startsWith('- ') || line.startsWith('* '))
}

/**
 * Index of the first retained message: the retained tail of `workingSet`,
 * moved forward past any leading `tool` message, so the retained set never
 * opens with a tool result whose call was folded into the summary (specs/turn
 * R4a: every tool result in a request is paired with its call).
 */
export function retainedStart(workingSet: readonly ChatMessage[], retainedMessages: number): number {
  let start = Math.max(0, workingSet.length - retainedMessages)
  while (start < workingSet.length && workingSet[start]?.role === 'tool') start += 1
  return start
}

/**
 * R6/R8: the post-compaction working set — the trimmed summary as the first
 * message (R12 applies to summary texts too), followed by the retained last
 * messages, in order. The optional R21 `recoveryBlock` (〔2026-12-04 补〕,
 * non-empty text only) is appended to the same message's text after a blank
 * line; without it the message is byte-identical to the pre-R21 shape. The
 * input working set is never mutated. 〔2026-12-13 修订〕`retainedMessages`
 * (R6's K, the policy's `maxMessages` else 4) sizes the retained tail.
 */
export function withSummaryMessage(
  workingSet: readonly ChatMessage[],
  summary: string,
  recoveryBlock?: string | undefined,
  retainedMessages: number = RETAINED_MESSAGE_COUNT,
): ChatMessage[] {
  const retained = workingSet.slice(retainedStart(workingSet, retainedMessages))
  let text = `${SUMMARY_PREFIX}\n\n${trimText(summary)}`
  if (recoveryBlock !== undefined && recoveryBlock !== '') text = `${text}\n\n${recoveryBlock}`
  const summaryMessage: ChatMessage = {
    role: 'user',
    content: [{ type: 'text', text }],
  }
  return [summaryMessage, ...retained]
}
