import { describe, expect, it } from 'vitest'

import { fillEmptyReasoningContent } from './reasoning-replay.js'

/**
 * DeepSeek empty-field fill (S-06 R15, E28): when one assistant message in the
 * request carries a non-empty `reasoning_content`, the vendor requires the
 * field on EVERY assistant message that has `tool_calls` — the replayed
 * history messages that never streamed reasoning get `reasoning_content: ""`.
 */

/** An assistant message with tool calls and no `reasoning_content` field. */
function toolCallMessage(id: string): Record<string, unknown> {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: 'list-dir', arguments: '{"path":"."}' } }],
  }
}

function bodyOf(messages: readonly Record<string, unknown>[]): string {
  return JSON.stringify({ model: 'deepseek-chat', stream: true, messages })
}

describe('fillEmptyReasoningContent (S-06 R15 E28)', () => {
  it('fills assistant tool-call messages when another assistant message has non-empty reasoning_content', () => {
    const body = bodyOf([
      { role: 'user', content: 'hi' },
      toolCallMessage('call_1'),
      { role: 'tool', tool_call_id: 'call_1', content: 'a.ts' },
      { ...toolCallMessage('call_2'), reasoning_content: 'why' },
    ])
    const filled = JSON.parse(fillEmptyReasoningContent(body)) as { messages: Record<string, unknown>[] }
    expect(filled.messages[1]).toEqual({ ...toolCallMessage('call_1'), reasoning_content: '' })
    // The message that already carries reasoning is left as is.
    expect(filled.messages[3]).toEqual({ ...toolCallMessage('call_2'), reasoning_content: 'why' })
  })

  it('changes nothing when no assistant message has non-empty reasoning_content', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }, toolCallMessage('call_1')])
    expect(fillEmptyReasoningContent(body)).toBe(body)
  })

  it('leaves an existing empty-string reasoning_content untouched', () => {
    // "" alone never activates the fill: the body passes through byte-identical.
    const quiet = bodyOf([{ ...toolCallMessage('call_3'), reasoning_content: '' }])
    expect(fillEmptyReasoningContent(quiet)).toBe(quiet)
    // When another message activates the fill, the "" value is kept as "".
    const active = bodyOf([
      { ...toolCallMessage('call_3'), reasoning_content: '' },
      { ...toolCallMessage('call_2'), reasoning_content: 'why' },
    ])
    const filled = JSON.parse(fillEmptyReasoningContent(active)) as { messages: Record<string, unknown>[] }
    expect(filled.messages[0]).toEqual({ ...toolCallMessage('call_3'), reasoning_content: '' })
    expect(filled.messages[1]).toEqual({ ...toolCallMessage('call_2'), reasoning_content: 'why' })
  })

  it('returns a body that is not JSON unchanged', () => {
    const body = '<html>502 Bad Gateway</html>'
    expect(fillEmptyReasoningContent(body)).toBe(body)
  })

  it('leaves assistant messages without tool_calls alone, including empty tool_calls arrays', () => {
    const body = bodyOf([
      { role: 'assistant', content: 'plain answer' },
      { role: 'assistant', content: null, tool_calls: [] },
      { ...toolCallMessage('call_1'), reasoning_content: 'why' },
    ])
    expect(fillEmptyReasoningContent(body)).toBe(body)
  })
})
