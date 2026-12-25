import { describe, expect, it } from 'vitest'

import { buildSummaryRequest, isWellFormedSummary, retainedStart, withSummaryMessage } from './summary.js'
import { SUMMARY_PREFIX } from './summary.js'
import type { ChatMessage } from '@infinia/v2-protocol'

const WELL_FORMED = [
  '## Goal',
  '- Ship the context manager',
  '',
  '## Decisions',
  '- Keep 0.8 fixed',
  '',
  '## Facts',
  '- Tests are green',
  '',
  '## Open items',
  '(none)',
  '',
].join('\n')

const VALID_ALL_NONE = ['## Goal', '(none)', '', '## Decisions', '(none)', '', '## Facts', '(none)', '', '## Open items', '(none)'].join('\n')

function user(text: string): ChatMessage {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function assistant(text: string): ChatMessage {
  return { role: 'assistant', content: [{ type: 'text', text }] }
}

describe('buildSummaryRequest', () => {
  it('builds a single user message and carries no tools (R6)', () => {
    const request = buildSummaryRequest([user('first message'), assistant('second message')])
    expect(request.tools).toBeUndefined()
    expect(request.messages).toHaveLength(1)
    expect(request.messages[0]?.role).toBe('user')
    const text = request.messages[0]?.content[0]
    expect(text?.type).toBe('text')
  })

  it('states the R7 format and the 400-word cap (R6)', () => {
    const request = buildSummaryRequest([user('hello')])
    const text = request.messages[0]?.content[0]
    if (text?.type !== 'text') throw new Error('expected a text part')
    expect(text.text).toContain('## Goal')
    expect(text.text).toContain('## Decisions')
    expect(text.text).toContain('## Facts')
    expect(text.text).toContain('## Open items')
    expect(text.text).toContain('400')
  })

  it('lists each folded message text (R6)', () => {
    const folded: ChatMessage[] = [
      user('please read the file'),
      {
        role: 'assistant',
        content: [
          { type: 'tool_call', callId: 'c1', name: 'read-file', arguments: { path: 'a.txt' } },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool_result',
            callId: 'c1',
            content: [{ type: 'text', text: 'file contents here' }],
            isError: false,
          },
        ],
      },
    ]
    const request = buildSummaryRequest(folded)
    const text = request.messages[0]?.content[0]
    if (text?.type !== 'text') throw new Error('expected a text part')
    expect(text.text).toContain('please read the file')
    expect(text.text).toContain('read-file')
    expect(text.text).toContain('file contents here')
  })
})

describe('isWellFormedSummary', () => {
  it('accepts the exact four sections in order (R7)', () => {
    expect(isWellFormedSummary(WELL_FORMED)).toBe(true)
    expect(isWellFormedSummary(VALID_ALL_NONE)).toBe(true)
  })

  it('rejects a missing section (E10)', () => {
    const missing = WELL_FORMED.split('\n').filter((line) => line !== '## Open items').join('\n')
    expect(isWellFormedSummary(missing)).toBe(false)
  })

  it('rejects out-of-order sections (R7)', () => {
    const reordered = [
      '## Goal',
      '- g',
      '',
      '## Facts',
      '- f',
      '',
      '## Decisions',
      '- d',
      '',
      '## Open items',
      '(none)',
    ].join('\n')
    expect(isWellFormedSummary(reordered)).toBe(false)
  })

  it('rejects extra or foreign sections (R7 exactly four)', () => {
    const extra = WELL_FORMED.replace('## Open items', '## Notes')
    expect(isWellFormedSummary(extra)).toBe(false)
    expect(isWellFormedSummary(`${WELL_FORMED}## Extra\n- x\n`)).toBe(false)
  })

  it('rejects prose or empty section bodies (R7 bullet lists)', () => {
    const prose = WELL_FORMED.replace('- Ship the context manager', 'Ship the context manager.')
    expect(isWellFormedSummary(prose)).toBe(false)
    const emptySection = WELL_FORMED.replace('- Keep 0.8 fixed\n', '')
    expect(isWellFormedSummary(emptySection)).toBe(false)
  })

  it('rejects non-summary text', () => {
    expect(isWellFormedSummary('')).toBe(false)
    expect(isWellFormedSummary('no headings at all')).toBe(false)
  })
})

describe('withSummaryMessage', () => {
  it('prepends the prefixed summary and keeps the last 4 messages (R6/R8)', () => {
    const workingSet = Array.from({ length: 30 }, (_, i) =>
      user(`message ${i}`),
    )
    const next = withSummaryMessage(workingSet, WELL_FORMED)
    expect(next).toHaveLength(5)
    const first = next[0]
    expect(first?.role).toBe('user')
    const part = first?.content[0]
    if (part?.type !== 'text') throw new Error('expected a text part')
    expect(part.text.startsWith(SUMMARY_PREFIX)).toBe(true)
    expect(part.text).toContain('Ship the context manager')
    expect(next.slice(1)).toEqual(workingSet.slice(-4))
  })

  it('trims an oversized summary before injecting it (R12)', () => {
    const workingSet = [user('a'), assistant('b'), user('c'), assistant('d')]
    const oversized = `## Goal\n- ${'x'.repeat(60_000)}\n\n## Decisions\n(none)\n\n## Facts\n(none)\n\n## Open items\n(none)\n`
    const next = withSummaryMessage(workingSet, oversized)
    const part = next[0]?.content[0]
    if (part?.type !== 'text') throw new Error('expected a text part')
    expect(part.text).toContain('[truncated:')
    expect(part.text.startsWith(SUMMARY_PREFIX)).toBe(true)
  })

  it('keeps the policy retained count when one is given (R6, 2026-12-13)', () => {
    const workingSet = [user('a'), assistant('b'), user('c'), assistant('d'), user('e'), assistant('f'), user('g')]
    const next = withSummaryMessage(workingSet, '## Goal\n- x\n## Decisions\n- x\n## Facts\n- x\n## Open items\n- x', undefined, 6)
    expect(next).toHaveLength(7)
    expect(next.slice(1)).toEqual(workingSet.slice(-6))
    // The default (no count) keeps the last 4.
    const plain = withSummaryMessage(workingSet, '## Goal\n- x\n## Decisions\n- x\n## Facts\n- x\n## Open items\n- x')
    expect(plain.slice(1)).toEqual(workingSet.slice(-4))
  })
})

describe('retainedStart (specs/turn R4a: no orphan tool result after compaction)', () => {
  const text = (role: 'user' | 'assistant'): ChatMessage => ({ role, content: [{ type: 'text', text: 'x' }] })
  const tool: ChatMessage = { role: 'tool', content: [{ type: 'tool_result', callId: 'c1', content: [{ type: 'text', text: 'r' }], isError: false }] }

  it('moves the cut past tool results whose calls are folded', () => {
    const workingSet = [text('user'), text('assistant'), tool, text('user')]
    expect(retainedStart(workingSet, 2)).toBe(3)
    expect(withSummaryMessage(workingSet, 's', undefined, 2).map((message) => message.role)).toEqual(['user', 'user'])
  })

  it('keeps a cut that already opens on a non-tool message', () => {
    const workingSet = [text('user'), tool, text('assistant'), text('user')]
    expect(retainedStart(workingSet, 2)).toBe(2)
  })
})
