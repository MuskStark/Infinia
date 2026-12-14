import { describe, expect, it } from 'vitest'

import { applyCompatRules } from './compat-rules.js'

/**
 * S-06 R21 (E47/E48): the named openai-compatible body rules, as pure
 * transforms over the serialized request body. Each rule: body that is not
 * JSON passes through byte-for-byte; `drop_reasoning_effort` removes the
 * top-level field; `temperature_one` pins temperature and drops top_p;
 * `reasoning_content_empty_on_tool_calls` is R15's fill, selectable.
 */

/** An assistant message with tool calls and no `reasoning_content` field. */
function toolCallMessage(id: string): Record<string, unknown> {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: 'list-dir', arguments: '{"path":"."}' } }],
  }
}

function bodyOf(messages: readonly Record<string, unknown>[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ model: 'm', stream: true, messages, ...extra })
}

describe('applyCompatRules (S-06 R21)', () => {
  it('no rules (or an empty list) returns the body untouched', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { temperature: 0.2 })
    expect(applyCompatRules(body, undefined)).toBe(body)
    expect(applyCompatRules(body, [])).toBe(body)
  })

  it('a non-JSON body passes through byte-for-byte under any rule', () => {
    const body = 'not json {{'
    for (const rules of [['drop_reasoning_effort'], ['temperature_one'], ['reasoning_content_empty_on_tool_calls']]) {
      expect(applyCompatRules(body, rules)).toBe(body)
    }
  })

  it('drop_reasoning_effort removes only the top-level reasoning_effort', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { reasoning_effort: 'high', temperature: 0.2, top_p: 0.9 })
    const out = JSON.parse(applyCompatRules(body, ['drop_reasoning_effort'])) as Record<string, unknown>
    expect('reasoning_effort' in out).toBe(false)
    expect(out['temperature']).toBe(0.2)
    expect(out['top_p']).toBe(0.9)
    expect(out['model']).toBe('m')
  })

  it('drop_reasoning_effort is a no-op when the field is absent', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }])
    expect(JSON.parse(applyCompatRules(body, ['drop_reasoning_effort']))).toEqual(JSON.parse(body))
  })

  it('temperature_one pins temperature to 1 and deletes top_p', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { temperature: 0.2, top_p: 0.9 })
    const out = JSON.parse(applyCompatRules(body, ['temperature_one'])) as Record<string, unknown>
    expect(out['temperature']).toBe(1)
    expect('top_p' in out).toBe(false)
  })

  it('temperature_one adds temperature when absent and still deletes top_p', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { top_p: 0.9 })
    const out = JSON.parse(applyCompatRules(body, ['temperature_one'])) as Record<string, unknown>
    expect(out['temperature']).toBe(1)
    expect('top_p' in out).toBe(false)
  })

  it('reasoning_content_empty_on_tool_calls applies the R15 fill explicitly', () => {
    const body = bodyOf([toolCallMessage('call_1'), { ...toolCallMessage('call_2'), reasoning_content: 'why' }])
    const out = JSON.parse(applyCompatRules(body, ['reasoning_content_empty_on_tool_calls'])) as {
      messages: Record<string, unknown>[]
    }
    expect(out.messages[0]).toEqual({ ...toolCallMessage('call_1'), reasoning_content: '' })
    expect(out.messages[1]).toEqual({ ...toolCallMessage('call_2'), reasoning_content: 'why' })
  })

  it('rules apply in request order and compose', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { reasoning_effort: 'high', temperature: 0.2, top_p: 0.9 })
    const out = JSON.parse(
      applyCompatRules(body, ['temperature_one', 'drop_reasoning_effort']),
    ) as Record<string, unknown>
    expect('reasoning_effort' in out).toBe(false)
    expect(out['temperature']).toBe(1)
    expect('top_p' in out).toBe(false)
  })

  it('unknown rule names are ignored by the adapter (schema rejects them upstream)', () => {
    const body = bodyOf([{ role: 'user', content: 'hi' }], { reasoning_effort: 'high' })
    expect(JSON.parse(applyCompatRules(body, ['not_a_rule'] as never[]))).toEqual(JSON.parse(body))
  })
})
