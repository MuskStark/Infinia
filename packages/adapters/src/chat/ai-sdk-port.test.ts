import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

// S-06 E1/E2/E3 equivalents over the AI SDK transport (2026-12-03 改): the
// injected fetch captures the outgoing request and replays raw vendor SSE, so
// both directions are asserted against real wire shapes.

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

/** The exact `content` text DeepSeek answered with instead of tool_calls. */
const DSML_FIXTURE = readFileSync(new URL('./fixtures/deepseek-dsml-calls.txt', import.meta.url), 'utf8')

function port(model = 'gpt-4o') {
  return (responses: Parameters<typeof scriptedFetch>[0], options: { maxAttempts?: number } = {}) => {
    const { fetcher, calls } = scriptedFetch(responses)
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model },
      { fetch: fetcher, ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}) },
    )
    return { chatPort, calls }
  }
}

function sseChunk(delta: Record<string, unknown>, finishReason: string | null = null): string {
  return JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finishReason }] })
}

function usageChunk(): string {
  return JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } })
}

describe('openai-compatible over the AI SDK transport', () => {
  it('E1: assembles a plain text stream with usage and finish', async () => {
    const body = SSE([
      sseChunk({ role: 'assistant' }),
      sseChunk({ content: 'Hel' }),
      sseChunk({ content: 'lo' }),
      sseChunk({}, 'stop'),
      usageChunk(),
      '[DONE]',
    ])
    const { chatPort, calls } = port()([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const expected: ChatEvent[] = [
      { type: 'text.delta', delta: 'Hel' },
      { type: 'text.delta', delta: 'lo' },
      { type: 'usage', usage: { inputTokens: 9, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ]
    expect(events).toEqual(expected)
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/chat/completions')
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test')
    expect(calls[0]?.headers['content-type']).toBe('application/json')
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
    expect(outgoing['model']).toBe('gpt-4o')
    expect(outgoing['stream']).toBe(true)
    expect(outgoing['stream_options']).toEqual({ include_usage: true })
    expect(calls[0]?.body).not.toContain('sk-test')
  })

  it('maps `reasoning_content` deltas to reasoning.delta events', async () => {
    const body = SSE([
      sseChunk({ reasoning_content: 'why' }),
      sseChunk({ content: 'ans' }),
      sseChunk({}, 'stop'),
      '[DONE]',
    ])
    const { chatPort } = port()([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    expect(events).toEqual([
      { type: 'reasoning.delta', delta: 'why' },
      { type: 'text.delta', delta: 'ans' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E2: assembles an incremental tool-call stream and finishes with tool_calls', async () => {
    const body = SSE([
      sseChunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'get_weather', arguments: '' } }] }),
      sseChunk({ tool_calls: [{ index: 0, function: { arguments: '{"loc' } }] }),
      sseChunk({ tool_calls: [{ index: 0, function: { arguments: 'ation":"SF"}' } }] }),
      sseChunk({}, 'tool_calls'),
      '[DONE]',
    ])
    const { chatPort } = port()([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const expected: ChatEvent[] = [
      { type: 'tool_call.begin', callId: 'call_a', name: 'get_weather' },
      { type: 'tool_call.delta', callId: 'call_a', argumentsDelta: '{"loc' },
      { type: 'tool_call.delta', callId: 'call_a', argumentsDelta: 'ation":"SF"}' },
      { type: 'tool_call.end', callId: 'call_a' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } },
      { type: 'finish', reason: 'tool_calls' },
    ]
    expect(events).toEqual(expected)
    const assembled = events
      .flatMap((event) => (event.type === 'tool_call.delta' ? [event.argumentsDelta] : []))
      .join('')
    expect(JSON.parse(assembled)).toEqual({ location: 'SF' })
  })

  it('E3: sends tools, history tool calls/results, images and generation params in the vendor shape', async () => {
    const request: ChatRequest = {
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'sys' }] },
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
                { type: 'image', mediaType: 'image/jpeg', data: 'BBBB' },
              ],
              isError: false,
            },
          ],
        },
      ],
      tools: [{ name: 'get_weather', description: 'd', parameters: { type: 'object' } }],
      temperature: 0.2,
      topP: 0.9,
      maxOutputTokens: 512,
    }
    const body = SSE([sseChunk({}, 'stop'), '[DONE]'])
    const { chatPort, calls } = port()([{ status: 200, body }])
    await collectEvents(chatPort.stream(request, new AbortController().signal))
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
    expect(outgoing['messages']).toEqual([
      { role: 'system', content: 'sys' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'get_weather', arguments: '{"loc":"SF"}' } }],
      },
      // Text-only results keep the plain string; when a result also carries an
      // image the SDK serializes the parts to a JSON string (the OpenAI
      // `role:"tool"` content is a string on the wire — nothing is lost).
      {
        role: 'tool',
        tool_call_id: 'call_a',
        content: JSON.stringify([
          { type: 'text', text: '20C' },
          { type: 'image-data', data: 'BBBB', mediaType: 'image/jpeg' },
        ]),
      },
    ])
    expect(outgoing['tools']).toEqual([
      { type: 'function', function: { name: 'get_weather', description: 'd', parameters: { type: 'object' } } },
    ])
    expect(outgoing['temperature']).toBe(0.2)
    expect(outgoing['top_p']).toBe(0.9)
    expect(outgoing['max_tokens']).toBe(512)
  })

  it('uses one custom baseUrl verbatim (the /chat/completions suffix is the AI SDK path)', async () => {
    const body = SSE([sseChunk({}, 'stop'), '[DONE]'])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', baseUrl: 'https://proxy.example.com/v1', apiKey: 'k', model: 'm' },
      { fetch: fetcher },
    )
    await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    expect(calls[0]?.url).toBe('https://proxy.example.com/v1/chat/completions')
  })

  it('converts a DeepSeek DSML text answer into tool-call events end to end', async () => {
    // Split the captured content across two SSE chunks to exercise buffering.
    const half = Math.floor(DSML_FIXTURE.length / 2)
    const body = SSE([
      sseChunk({ content: DSML_FIXTURE.slice(0, half) }),
      sseChunk({ content: DSML_FIXTURE.slice(half) }),
      sseChunk({}, 'stop'),
      usageChunk(),
      '[DONE]',
    ])
    const { chatPort } = port('deepseek-flash')([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    // The markup itself never reaches the user as an answer…
    const answerText = events.flatMap((event) => (event.type === 'text.delta' ? [event.delta] : [])).join('')
    expect(answerText).not.toContain('DSML')
    // …and the tool call arrives in the normalized shape instead.
    expect(events).toContainEqual({ type: 'tool_call.begin', callId: 'text-tool-1', name: 'list-dir' })
    expect(events).toContainEqual({ type: 'tool_call.delta', callId: 'text-tool-1', argumentsDelta: '{"path":"."}' })
    expect(events).toContainEqual({ type: 'tool_call.end', callId: 'text-tool-1' })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' })
  })
})

// S-06 R15 (2026-12-04 实测): a tool-call step's reasoning is replayed to the
// vendors that accept unsigned reasoning (openai-compatible) and dropped for
// the ones that reject it (anthropic / gemini) — the ZCode rule: canonical
// history keeps reasoning, the adapter projects it per vendor.

describe('reasoning replay over the AI SDK transport (S-06 R15)', () => {
  const REASONING_REQUEST: ChatRequest = {
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'why' },
          { type: 'tool_call', callId: 'call_a', name: 'get_weather', arguments: { loc: 'SF' } },
        ],
      },
      {
        role: 'tool',
        content: [{ type: 'tool_result', callId: 'call_a', content: [{ type: 'text', text: '20C' }], isError: false }],
      },
    ],
  }

  it('openai-compatible: the reasoning part rides the tool-call assistant message as reasoning_content', async () => {
    const body = SSE([sseChunk({}, 'stop'), '[DONE]'])
    const { chatPort, calls } = port()([{ status: 200, body }])
    await collectEvents(chatPort.stream(REASONING_REQUEST, new AbortController().signal))
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as { messages: Record<string, unknown>[] }
    expect(outgoing.messages[1]).toEqual({
      role: 'assistant',
      content: null,
      reasoning_content: 'why',
      tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'get_weather', arguments: '{"loc":"SF"}' } }],
    })
  })

  it('anthropic: the same request sends no thinking block and no reasoning field', async () => {
    const body = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ]
      .map((frame) => `${frame}\n\n`)
      .join('')
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher },
    )
    await collectEvents(chatPort.stream(REASONING_REQUEST, new AbortController().signal))
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as { messages: Record<string, unknown>[] }
    expect(outgoing.messages[1]).toEqual({
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'call_a', name: 'get_weather', input: { loc: 'SF' } }],
    })
    const wire = JSON.stringify(outgoing)
    expect(wire).not.toContain('thinking')
    expect(wire).not.toContain('reasoning')
  })
})

// S-06 R19 (2026-12-04 补): the `usage` event carries the vendor-reported
// cache-read and reasoning breakdowns as optional fields — present only when
// the vendor reported them (E41), absent otherwise (E42), never NaN.

describe('usage breakdowns over the AI SDK transport (S-06 R19)', () => {
  function sseUsage(usage: Record<string, unknown>): string {
    return JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', choices: [], usage })
  }

  it('E41: a usage chunk with cached/reasoning details maps the optional fields', async () => {
    const body = SSE([
      sseChunk({ content: 'ok' }),
      sseChunk({}, 'stop'),
      sseUsage({
        prompt_tokens: 25,
        completion_tokens: 89,
        prompt_tokens_details: { cached_tokens: 20 },
        completion_tokens_details: { reasoning_tokens: 40 },
      }),
      '[DONE]',
    ])
    const { chatPort } = port()([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    expect(events).toEqual([
      { type: 'text.delta', delta: 'ok' },
      {
        type: 'usage',
        usage: { inputTokens: 25, outputTokens: 89, cachedInputTokens: 20, reasoningTokens: 40 },
      },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E42: a plain usage chunk keeps the event free of the breakdown fields', async () => {
    const body = SSE([
      sseChunk({ content: 'ok' }),
      sseChunk({}, 'stop'),
      sseUsage({
        prompt_tokens: 9,
        completion_tokens: 2,
        prompt_tokens_details: { cached_tokens: null },
        completion_tokens_details: { reasoning_tokens: -5 },
      }),
      '[DONE]',
    ])
    const { chatPort } = port()([{ status: 200, body }])
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    expect(events).toEqual([
      { type: 'text.delta', delta: 'ok' },
      { type: 'usage', usage: { inputTokens: 9, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ])
  })
})
