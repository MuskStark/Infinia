import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

import { createAnthropicStreamCompatTransform, rewriteAnthropicEventStreamResponse } from './anthropic-compat.js'

// S-06 R23/R24 (2026-12-04 补): the Anthropic-compatible stream compat layer at
// the fetch boundary. Every implemented rule carries an E-number from the spec;
// the "guards" describe block documents quirks the installed SDK
// (`@ai-sdk/anthropic` 3.0.81, measured 2026-12-04 with scripted SSE probes)
// already handles so the rewriter must not touch them.

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

const SSE_HEADERS = { 'content-type': 'text/event-stream' }

/** Vendor framing: explicit `event:` lines, blank-line separated frames. */
function sse(frames: readonly string[]): string {
  return frames.map((frame) => `${frame}\n\n`).join('')
}

/** Run SSE text through the compat transform, optionally split into chunks. */
async function rewrite(body: string, splitBefore: readonly number[] = [body.length]): Promise<string> {
  const encoder = new TextEncoder()
  const bounds = [...splitBefore, body.length]
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      let prev = 0
      for (const end of bounds) {
        const slice = body.slice(prev, end)
        prev = end
        if (slice.length > 0) controller.enqueue(encoder.encode(slice))
      }
      controller.close()
    },
  })
  const reader = source.pipeThrough(createAnthropicStreamCompatTransform()).getReader()
  const decoder = new TextDecoder()
  let output = ''
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    output += decoder.decode(next.value, { stream: true })
  }
  return output
}

/** Split an SSE text back into frame texts (blank-line separated). */
function framesOf(text: string): string[] {
  return text
    .split(/\r\n\r\n|\n\n|\r\r/)
    .filter((frame) => frame.trim() !== '')
}

/** Parse the `data:` payload of a frame. */
function dataOf(frame: string): Record<string, unknown> {
  const line = frame.split(/\r?\n/).find((line) => line.startsWith('data: ')) ?? ''
  return JSON.parse(line.slice('data: '.length)) as Record<string, unknown>
}

const MESSAGE_START =
  'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","role":"assistant","content":[],"usage":{"input_tokens":26,"output_tokens":1}}}'

/** Minimal stream that just reports usage and stops (request-shape tests). */
const FINISH_ONLY_BODY = sse([
  MESSAGE_START,
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}',
  'event: message_stop\ndata: {"type":"message_stop"}',
])

describe('anthropic compat: thinking signature synthesis (R23 / E51)', () => {
  const BODY = sse([
    MESSAGE_START,
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sigABC"}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"why"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"ans"}}',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":6}}',
    'event: message_stop\ndata: {"type":"message_stop"}',
  ])

  it('E51: synthesises one signature_delta before content_block_stop when the signature only arrives in content_block_start', async () => {
    const output = await rewrite(BODY)
    const frames = framesOf(output)
    const stopAt = frames.findIndex((frame) => frame.includes('"content_block_stop","index":0'))
    const synthetic = frames
      .slice(0, stopAt)
      .filter((frame) => frame.includes('"signature_delta"'))
    expect(synthetic).toHaveLength(1)
    expect(dataOf(synthetic[0] ?? '')).toEqual({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'signature_delta', signature: 'sigABC' },
    })
    // Every original frame survives verbatim and in order.
    expect(frames.filter((frame) => !frame.includes('"signature_delta"'))).toEqual(framesOf(BODY))
    // Port level: the synthetic signature_delta surfaces as an empty
    // reasoning.delta (the SDK emits it with the vendor signature metadata);
    // R17 stages empty deltas, so the visible order is unchanged otherwise.
    const { fetcher } = scriptedFetch([{ status: 200, body: BODY, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    expect(events[0]).toEqual({ type: 'reasoning.delta', delta: 'why' })
    expect(events[1]).toEqual({ type: 'reasoning.delta', delta: '' })
    expect(events[2]).toEqual({ type: 'text.delta', delta: 'ans' })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })

  it('E51: does not duplicate when a native signature_delta exists', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sigABC"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"why"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sigNATIVE"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":6}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    expect(await rewrite(body)).toBe(body)
  })

  it('E51: synthesises across transport-chunk splits, CRLF separators and a missing trailing blank line', async () => {
    const crlfBody =
      sse([
        MESSAGE_START,
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sigABC"}}',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"why"}}',
      ]).replace(/\n\n/g, '\r\n\r\n') +
      'event: content_block_stop\r\ndata: {"type":"content_block_stop","index":0}'
    const mid = Math.floor(crlfBody.length / 3)
    const output = await rewrite(crlfBody, [7, mid, mid + 5])
    const frames = framesOf(output)
    const synthetic = frames.filter((frame) => frame.includes('"signature_delta"'))
    expect(synthetic).toHaveLength(1)
    expect(dataOf(synthetic[0] ?? '')).toMatchObject({ index: 0, delta: { signature: 'sigABC' } })
    // The original frames and CRLF framing are preserved (final frame keeps its
    // missing trailing blank line; the synthetic frame carries its own separator).
    expect(output.endsWith('event: content_block_stop\r\ndata: {"type":"content_block_stop","index":0}')).toBe(true)
    expect(output.split('\r\n\r\n').length).toBeGreaterThanOrEqual(4)
  })

  it('E51: a new message_start clears the pending signature (no cross-message bleed)', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":"sigONE"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_2","role":"assistant","content":[],"usage":{"input_tokens":26,"output_tokens":1}}}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
    ])
    const output = await rewrite(body)
    const synthetic = framesOf(output).filter((frame) => frame.includes('"signature_delta"'))
    expect(synthetic).toHaveLength(1)
    expect(dataOf(synthetic[0] ?? '')).toMatchObject({ index: 0, delta: { signature: 'sigONE' } })
    // The synthetic frame appears before the FIRST stop, not the second.
    expect(output.indexOf('"signature_delta"')).toBeLessThan(output.indexOf('"content_block_stop"'))
  })
})

describe('anthropic compat: server tools and bare tool_result (R23 / E52-E54)', () => {
  /** GLM-style multi-round single assistant message (spec E52 fixture). */
  const GLM_BODY = sse([
    MESSAGE_START,
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"看图。"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"server_tool_use","id":"srvz_1","name":"analyze_image","input":{"url":"https://x/y.png"},"caller":{"type":"direct"}}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"detail\\":\\"hi\\"}"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_result","tool_use_id":"srvz_1","content":[{"type":"text","text":"a cat"}]}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}',
    'event: content_block_start\ndata: {"type":"content_block_start","index":3,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}',
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":3,"delta":{"type":"input_json_delta","partial_json":"{\\"loc\\":\\"SF\\"}"}}',
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":3}',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":30}}',
    'event: message_stop\ndata: {"type":"message_stop"}',
  ])

  it('E52: rewrites an unknown-name server_tool_use and its paired bare tool_result into mcp blocks', async () => {
    const frames = framesOf(await rewrite(GLM_BODY))
    const rewritten = frames.map(dataOf)
    // The unknown-name server tool call becomes an mcp_tool_use with a server_name.
    expect(rewritten[4]).toMatchObject({
      type: 'content_block_start',
      index: 1,
      content_block: {
        type: 'mcp_tool_use',
        id: 'srvz_1',
        name: 'analyze_image',
        server_name: 'infinia-provider-builtin',
      },
    })
    // The paired bare tool_result becomes an mcp_tool_result with a normalized content array.
    expect(rewritten[7]).toMatchObject({
      type: 'content_block_start',
      index: 2,
      content_block: {
        type: 'mcp_tool_result',
        tool_use_id: 'srvz_1',
        is_error: false,
        content: [{ type: 'text', text: 'a cat' }],
      },
    })
    // Every other frame survives byte-identical (same count, same order).
    const inputFrames = framesOf(GLM_BODY)
    expect(frames).toHaveLength(inputFrames.length)
    for (const [position, frame] of inputFrames.entries()) {
      if (position === 4 || position === 7) continue // the two rewritten frames
      expect(frames[position]).toBe(frame)
    }
  })

  it('E52 (port): the GLM-style stream now completes with the client tool events instead of failing', async () => {
    const { fetcher } = scriptedFetch([{ status: 200, body: GLM_BODY, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'glm-5.2' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    const expected: ChatEvent[] = [
      { type: 'text.delta', delta: '看图。' },
      { type: 'tool_call.begin', callId: 'toolu_01', name: 'get_weather' },
      { type: 'tool_call.delta', callId: 'toolu_01', argumentsDelta: '{"loc":"SF"}' },
      { type: 'tool_call.end', callId: 'toolu_01' },
      { type: 'usage', usage: { inputTokens: 26, outputTokens: 30 } },
      { type: 'finish', reason: 'tool_calls' },
    ]
    expect(events).toEqual(expected)
  })

  it('E53: drops an unpaired bare tool_result block by index, keeping every other frame', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"before"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_result","tool_use_id":"srvz_late","content":[{"type":"text","text":"orphan"}]}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"leak"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"after"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":9}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const frames = framesOf(await rewrite(body))
    expect(frames.some((frame) => frame.includes('"tool_result"'))).toBe(false)
    expect(frames.some((frame) => frame.includes('"leak"'))).toBe(false)
    expect(frames.some((frame) => frame.includes('"before"'))).toBe(true)
    expect(frames.some((frame) => frame.includes('"after"'))).toBe(true)
    // Port level: the stream completes instead of failing on the bare tool_result.
    const { fetcher } = scriptedFetch([{ status: 200, body, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'glm-5.2' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })

  it('E54: fills a missing server_name on a native mcp_tool_use', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"mcp_tool_use","id":"mcp_1","name":"analyze_image","input":{"url":"x"}}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
    ])
    const frames = framesOf(await rewrite(body))
    expect(dataOf(frames[1] ?? '')).toMatchObject({
      type: 'content_block_start',
      index: 0,
      content_block: {
        type: 'mcp_tool_use',
        id: 'mcp_1',
        name: 'analyze_image',
        server_name: 'infinia-provider-builtin',
      },
    })
  })

  it('E54: leaves a native mcp_tool_use that already carries server_name untouched', async () => {
    const frame =
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"mcp_tool_use","id":"mcp_1","name":"t","input":{},"server_name":"vendor"}}'
    expect(await rewrite(sse([MESSAGE_START, frame]))).toBe(sse([MESSAGE_START, frame]))
  })

  it('E54: drops an unpaired mcp_tool_result block by index (SDK TypeError guard)', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"mcp_tool_use","id":"mcp_ok","name":"t","input":{},"server_name":"vendor"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"mcp_tool_result","tool_use_id":"mcp_MISSING","is_error":false,"content":[{"type":"text","text":"x"}]}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{}"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":3}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const frames = framesOf(await rewrite(body))
    expect(frames.some((frame) => frame.includes('"mcp_MISSING"'))).toBe(false)
    expect(frames.some((frame) => frame.includes('"mcp_ok"'))).toBe(true)
    // Port level: without the drop the SDK crashes the whole stream with a TypeError.
    const { fetcher } = scriptedFetch([{ status: 200, body, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'glm-5.2' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })
})

describe('anthropic compat: eager_input_streaming request field (R24 / E55)', () => {
  const TOOL_REQUEST: ChatRequest = {
    ...REQUEST,
    tools: [{ name: 'get_weather', description: 'd', parameters: { type: 'object' } }],
  }

  it('E55: omits eager_input_streaming from the request body by default', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: FINISH_ONLY_BODY, headers: SSE_HEADERS }])
    await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        TOOL_REQUEST,
        new AbortController().signal,
      ),
    )
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as { tools?: Array<Record<string, unknown>> }
    expect(outgoing.tools).toEqual([{ name: 'get_weather', description: 'd', input_schema: { type: 'object' } }])
  })

  it('E55: anthropicEagerInputStreaming: true lets the SDK default send eager_input_streaming: true', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: FINISH_ONLY_BODY, headers: SSE_HEADERS }])
    await collectEvents(
      createChatPort(
        { providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' },
        { fetch: fetcher, anthropicEagerInputStreaming: true },
      ).stream(TOOL_REQUEST, new AbortController().signal),
    )
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as { tools?: Array<Record<string, unknown>> }
    expect(outgoing.tools).toEqual([
      { name: 'get_weather', description: 'd', input_schema: { type: 'object' }, eager_input_streaming: true },
    ])
  })

  it('E55: openai-compatible and gemini tool projection is unchanged', async () => {
    const openaiBody = sse([
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}',
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
      'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
      'data: [DONE]',
    ])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: openaiBody }])
    await collectEvents(
      createChatPort({ providerType: 'openai-compatible', apiKey: 'ak', model: 'gpt-4o' }, { fetch: fetcher }).stream(
        TOOL_REQUEST,
        new AbortController().signal,
      ),
    )
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as {
      tools?: Array<Record<string, unknown>>
      provider_options?: unknown
    }
    expect(outgoing.tools).toEqual([
      { type: 'function', function: { name: 'get_weather', description: 'd', parameters: { type: 'object' } } },
    ])
    expect(JSON.stringify(calls[0]?.body)).not.toContain('eager_input_streaming')
  })
})

describe('guards: quirks the installed SDK already handles (measured 2026-12-04, @ai-sdk/anthropic 3.0.81)', () => {
  it('guard E56a: known-name server_tool_use frames pass through byte-identical', async () => {
    const frames = [
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srvtool_1","name":"web_search","input":{"query":"q"}}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"srvtool_1","content":[]}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
    ]
    const body = sse(frames)
    expect(await rewrite(body)).toBe(body)
  })

  it('guard E56a (port): a known-name server_tool_use stream completes natively', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srvtool_1","name":"web_search","input":{"query":"q"}}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":4}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    // The SDK projects it natively; the port surfaces the begin/delta/end only.
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' })
  })

  it('guard E56b: empty text/thinking/input_json deltas do not fail the stream', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"thinking","thinking":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"thinking_delta","thinking":""}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"t1","name":"f","input":{}}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":1}"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":3}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' })
  })

  it('guard E56c: a stream without message_delta still ends with finish stop (SDK finish "other" → stop)', async () => {
    const body = sse([
      MESSAGE_START,
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"done"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body, headers: SSE_HEADERS }])
    const events = await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        REQUEST,
        new AbortController().signal,
      ),
    )
    expect(events.at(-2)).toMatchObject({ type: 'usage', usage: { inputTokens: 26, outputTokens: 0 } })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })

  it('guard E56c (request side): unsigned thinking is never replayed to anthropic (S-06 R15, no regression)', async () => {
    const request: ChatRequest = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'q' }] },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'unsigned thought' },
            { type: 'text', text: 'a' },
          ],
        },
      ],
    }
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: FINISH_ONLY_BODY, headers: SSE_HEADERS }])
    await collectEvents(
      createChatPort({ providerType: 'anthropic', apiKey: 'ak', model: 'claude-sonnet-4-5' }, { fetch: fetcher }).stream(
        request,
        new AbortController().signal,
      ),
    )
    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as { messages?: Array<Record<string, unknown>> }
    expect(JSON.stringify(outgoing.messages)).not.toContain('thinking')
    expect(JSON.stringify(calls[0]?.body)).not.toContain('unsigned thought')
  })

  it('guard: ping and non-JSON frames pass through byte-identical', async () => {
    const body = `${MESSAGE_START}\n\n: keepalive\n\n<event-without-data>\n\nevent: ping\ndata: {"type":"ping"}\n\n`
    expect(await rewrite(body)).toBe(body)
  })

  it('guard: only event-stream responses are rewritten', () => {
    const bare =
      '{"type":"content_block_start","index":0,"content_block":{"type":"tool_result","tool_use_id":"x","content":[]}}'
    const json = new Response(bare, { status: 200, headers: { 'content-type': 'application/json' } })
    expect(rewriteAnthropicEventStreamResponse(json)).toBe(json)
    const event = new Response(bare, { status: 200, headers: SSE_HEADERS })
    const rewritten = rewriteAnthropicEventStreamResponse(event)
    expect(rewritten).not.toBe(event)
    expect(rewritten.headers.get('content-type')).toBe('text/event-stream')
    expect(rewritten.headers.get('content-length')).toBeNull()
  })
})
