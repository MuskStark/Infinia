import { describe, expect, it } from 'vitest'

import { ChatRequestSchema, type ChatEvent, type ChatRequest } from '../chat.js'
import { FakeChatPort } from './chat.js'

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
}

describe('FakeChatPort', () => {
  it('yields each scripted stream in order and records every request', async () => {
    const port = new FakeChatPort()
    port.enqueue([
      { type: 'text.delta', delta: 'He' },
      { type: 'tool_call.begin', callId: 'c_1', name: 'read-file' },
      { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: '{"pa' },
      { type: 'tool_call.delta', callId: 'c_1', argumentsDelta: 'th":}' },
      { type: 'tool_call.end', callId: 'c_1' },
      { type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } },
      { type: 'finish', reason: 'tool_calls' },
    ])
    port.enqueue([
      { type: 'reasoning.delta', delta: 'thinking' },
      { type: 'finish', reason: 'stop' },
    ])

    const first: ChatEvent[] = []
    for await (const event of port.stream(REQUEST, new AbortController().signal)) {
      first.push(event)
    }
    expect(first.map((event) => event.type)).toEqual([
      'text.delta',
      'tool_call.begin',
      'tool_call.delta',
      'tool_call.delta',
      'tool_call.end',
      'usage',
      'finish',
    ])

    const second: ChatEvent[] = []
    for await (const event of port.stream(REQUEST, new AbortController().signal)) {
      second.push(event)
    }
    expect(second.map((event) => event.type)).toEqual(['reasoning.delta', 'finish'])

    expect(port.requests).toHaveLength(2)
    expect(port.requests[0]?.messages[0]?.content[0]).toEqual({ type: 'text', text: 'hello' })
    expect(port.signals).toHaveLength(2)
    expect(port.pendingScriptCount).toBe(0)
  })

  it('stops mid-script when the signal aborts', async () => {
    const port = new FakeChatPort()
    port.enqueue([
      { type: 'text.delta', delta: 'a' },
      { type: 'text.delta', delta: 'b' },
      { type: 'finish', reason: 'stop' },
    ])
    const controller = new AbortController()
    const seen: ChatEvent[] = []
    for await (const event of port.stream(REQUEST, controller.signal)) {
      seen.push(event)
      if (seen.length === 1) controller.abort()
    }
    expect(seen.map((event) => event.type)).toEqual(['text.delta'])
  })

  it('throws when streamed without a queued script', async () => {
    const port = new FakeChatPort()
    await expect(async () => {
      for await (const _event of port.stream(REQUEST, new AbortController().signal)) {
        throw new Error('must not yield')
      }
    }).rejects.toThrow(/no scripted events/)
  })

  it('validates the ChatRequest schema both ways', () => {
    expect(ChatRequestSchema.parse(REQUEST).messages).toHaveLength(1)
    const invalid = {
      messages: [{ role: 'user', content: [{ type: 'mystery', text: '?' }] }],
    }
    expect(ChatRequestSchema.safeParse(invalid).success).toBe(false)
  })

  it('accepts reasoning/compat (S-06 R20/R21) and rejects an unknown compat rule name', () => {
    const withFields = ChatRequestSchema.parse({
      ...REQUEST,
      reasoning: { effort: 'high' },
      compat: ['drop_reasoning_effort', 'temperature_one'],
    })
    expect(withFields.reasoning).toEqual({ effort: 'high' })
    expect(withFields.compat).toEqual(['drop_reasoning_effort', 'temperature_one'])
    // E48: an unknown rule name is rejected at the schema, never forwarded.
    const unknownRule = { ...REQUEST, compat: ['not_a_rule'] }
    expect(ChatRequestSchema.safeParse(unknownRule).success).toBe(false)
    // An effort outside the four canonical levels is rejected too.
    const badEffort = { ...REQUEST, reasoning: { effort: 'xhigh' } }
    expect(ChatRequestSchema.safeParse(badEffort).success).toBe(false)
  })
})
