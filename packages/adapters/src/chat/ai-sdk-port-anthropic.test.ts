import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

// S-06 E5/E6/E3b equivalents over the AI SDK transport (2026-12-03 改): raw
// Anthropic Messages SSE replayed through the injected fetch; the outgoing
// request is asserted against the vendor shape (x-api-key, anthropic-version,
// max_tokens, tool_use/tool_result blocks).

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

/** Anthropic SSE with explicit `event:` lines (vendor framing, not bare data:). */
function sse(frames: readonly string[]): string {
  return frames.map((frame) => `${frame}\n\n`).join('')
}

describe('anthropic over the AI SDK transport', () => {
  it('E5: assembles a plain text stream, ignoring ping', async () => {
    const body = sse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","role":"assistant","content":[],"usage":{"input_tokens":25,"output_tokens":1}}}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: ping\ndata: {"type":"ping"}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"!"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":15}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const expected: ChatEvent[] = [
      { type: 'text.delta', delta: 'Hello' },
      { type: 'text.delta', delta: '!' },
      { type: 'usage', usage: { inputTokens: 25, outputTokens: 15 } },
      { type: 'finish', reason: 'stop' },
    ]
    expect(events).toEqual(expected)
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(calls[0]?.headers['x-api-key']).toBe('ak-test')
    expect(calls[0]?.headers['anthropic-version']).toBe('2023-06-01')
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
    expect(outgoing['max_tokens']).toBe(4096) // R10: Anthropic requires max_tokens; §3.8 default caps it
    expect(outgoing['stream']).toBe(true)
  })

  it('maps `thinking` deltas to reasoning.delta events', async () => {
    const body = sse([
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"why"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"ans"}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    expect(events[0]).toEqual({ type: 'reasoning.delta', delta: 'why' })
    expect(events[1]).toEqual({ type: 'text.delta', delta: 'ans' })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })

  it('E6: assembles a tool_use block from input_json_delta', async () => {
    const body = sse([
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"location\\": \\"San Francisco\\"}"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":89}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const expected: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'toolu_01', name: 'get_weather' },
      { type: 'tool_call.delta', callId: 'toolu_01', argumentsDelta: '{"location": "San Francisco"}' },
      { type: 'tool_call.end', callId: 'toolu_01' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 89 } },
      { type: 'finish', reason: 'tool_calls' },
    ]
    expect(events).toEqual(expected)
  })

  it('E3b: hoists system, requires max_tokens and maps tools + tool_use/tool_result history', async () => {
    const request: ChatRequest = {
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'sys' }] },
        { role: 'user', content: [{ type: 'text', text: 'q' }] },
        {
          role: 'user',
          content: [
            { type: 'text', text: '看图' },
            { type: 'image', mediaType: 'image/png', data: 'AAAA' },
          ],
        },
        {
          role: 'assistant',
          content: [{ type: 'tool_call', callId: 'call_a', name: 'get_weather', arguments: { loc: 'SF' } }],
        },
        {
          role: 'tool',
          content: [
            {
              type: 'tool_result',
              callId: 'call_a',
              content: [
                { type: 'text', text: '20C' },
                { type: 'image', mediaType: 'image/png', data: 'AAAA' },
              ],
              isError: false,
            },
          ],
        },
      ],
      tools: [{ name: 'get_weather', description: 'd', parameters: { type: 'object' } }],
    }
    const body = sse([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(request, new AbortController().signal))
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })

    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
    expect(outgoing['model']).toBe('claude-sonnet-4-5')
    expect(outgoing['max_tokens']).toBe(4096)
    expect(outgoing['system']).toEqual([{ type: 'text', text: 'sys' }])
    // R24 (S-06, 2026-12-04 补): eager_input_streaming is kept out of the
    // request body by default (the SDK default `true` broke Anthropic-
    // compatible gateways); `anthropicEagerInputStreaming: true` restores it.
    expect(outgoing['tools']).toEqual([{ name: 'get_weather', description: 'd', input_schema: { type: 'object' } }])
    // Consecutive user messages merge into one user turn (Anthropic's
    // alternating-roles rule; the SDK groups them before sending).
    expect(outgoing['messages']).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'q' },
          { type: 'text', text: '看图' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ],
      },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call_a', name: 'get_weather', input: { loc: 'SF' } }],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'call_a',
            content: [
              { type: 'text', text: '20C' },
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
            ],
          },
        ],
      },
    ])
  })
})
