import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '@infinia/v2-protocol'

import { buildRecoveryContextBlock, deriveRecentFilePaths } from './recovery.js'
import { SUMMARY_PREFIX, withSummaryMessage } from './summary.js'
import { trimText } from './trim.js'

/**
 * The post-compaction recovery context (S-05 R21/R22, 〔2026-12-04 补〕;
 * design reference: ZCode `rewind-compact.md`「Compact 之后的上下文布局」):
 * the working scene — recent file targets, todo state, skills listing — rides
 * the summary message as a trailing `<recovery-context>` block. Without it
 * the summary message is byte-identical to the pre-card behaviour (R8).
 */

const SUMMARY = [
  '## Goal',
  '- ship it',
  '## Decisions',
  '- keep it pure',
  '## Facts',
  '- tests green',
  '## Open items',
  '(none)',
].join('\n')

function user(text: string): ChatMessage {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function assistantToolCall(callId: string, name: string, argumentsValue: Record<string, unknown>): ChatMessage {
  return {
    role: 'assistant',
    content: [{ type: 'tool_call', callId, name, arguments: argumentsValue as never }],
  }
}

function toolResult(callId: string, name: string): ChatMessage {
  return {
    role: 'tool',
    content: [{ type: 'tool_result', callId, content: [{ type: 'text', text: `ok:${name}` }], isError: false }],
  }
}

describe('deriveRecentFilePaths (S-05 R22 / E20)', () => {
  it('orders by last occurrence, most recent last, and ignores non-file tools (E20)', () => {
    const messages: ChatMessage[] = [
      assistantToolCall('c1', 'read-file', { path: 'a.ts' }),
      toolResult('c1', 'read-file'),
      assistantToolCall('c2', 'edit-file', { path: 'b.ts' }),
      toolResult('c2', 'edit-file'),
      assistantToolCall('c3', 'run-command', { command: 'ls a.ts' }),
      toolResult('c3', 'run-command'),
      assistantToolCall('c4', 'read-file', { path: 'a.ts' }),
      toolResult('c4', 'read-file'),
      assistantToolCall('c5', 'write-file', {}),
      toolResult('c5', 'write-file'),
    ]
    expect(deriveRecentFilePaths(messages)).toEqual(['b.ts', 'a.ts'])
  })

  it('keeps at most the 5 most recently used paths', () => {
    const messages: ChatMessage[] = []
    const paths = ['one.ts', 'two.ts', 'three.ts', 'four.ts', 'five.ts', 'six.ts']
    let callId = 0
    for (const path of paths) {
      callId += 1
      messages.push(assistantToolCall(`c${String(callId)}`, 'read-file', { path }))
      messages.push(toolResult(`c${String(callId)}`, 'read-file'))
    }
    expect(deriveRecentFilePaths(messages)).toEqual(['two.ts', 'three.ts', 'four.ts', 'five.ts', 'six.ts'])
  })

  it('returns an empty list for a history without file tools', () => {
    expect(deriveRecentFilePaths([user('plain question')])).toEqual([])
    expect(deriveRecentFilePaths([])).toEqual([])
  })
})

describe('buildRecoveryContextBlock (S-05 R21 / E18)', () => {
  it('renders the exact template with data', () => {
    const block = buildRecoveryContextBlock({
      recentFilePaths: ['src/a.ts', 'src/b.ts'],
      todoText: '- [in-progress] ship the fix',
      skillsListing: '- commit-helper: writes commits',
    })
    expect(block).toBe(
      [
        '<recovery-context>',
        'Recent files (re-read before editing): src/a.ts, src/b.ts',
        'Todo state:',
        '- [in-progress] ship the fix',
        'Available skills:',
        '- commit-helper: writes commits',
        '</recovery-context>',
      ].join('\n'),
    )
  })

  it('falls back to (none) for empty file activity, todos and skills (E18/B2)', () => {
    const block = buildRecoveryContextBlock({ recentFilePaths: [], todoText: '', skillsListing: '' })
    expect(block).toBe(
      [
        '<recovery-context>',
        'Recent files (re-read before editing): (none)',
        'Todo state:',
        '(none)',
        'Available skills:',
        '(none)',
        '</recovery-context>',
      ].join('\n'),
    )
  })
})

describe('withSummaryMessage recovery block (S-05 R21 / E17, E19)', () => {
  const workingSet = [user('a'), user('b'), user('c'), user('d'), user('e'), user('f')]

  it('appends the block after the summary text (E17)', () => {
    const block = buildRecoveryContextBlock({
      recentFilePaths: ['a.ts'],
      todoText: '- [pending] follow up',
      skillsListing: '',
    })
    const next = withSummaryMessage(workingSet, SUMMARY, block)
    expect(next).toHaveLength(5)
    const part = next[0]?.content[0]
    if (part?.type !== 'text') throw new Error('expected a text part')
    expect(part.text.startsWith(SUMMARY_PREFIX)).toBe(true)
    expect(part.text.endsWith(`\n\n${block}`)).toBe(true)
    expect(next.slice(1)).toEqual(workingSet.slice(-4))
  })

  it('is byte-identical to the old shape without a block (E19/B3)', () => {
    const withBlock = withSummaryMessage(workingSet, SUMMARY, undefined)
    const oldShape = `${SUMMARY_PREFIX}\n\n${trimText(SUMMARY)}`
    const part = withBlock[0]?.content[0]
    if (part?.type !== 'text') throw new Error('expected a text part')
    expect(part.text).toBe(oldShape)
    // The same holds when the caller hands an empty string.
    const emptyBlock = withSummaryMessage(workingSet, SUMMARY, '')
    const emptyPart = emptyBlock[0]?.content[0]
    if (emptyPart?.type !== 'text') throw new Error('expected a text part')
    expect(emptyPart.text).toBe(oldShape)
  })
})
