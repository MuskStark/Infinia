import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import { createChatPort } from './index.js'
import { UpstreamError } from './errors.js'
import type { ChatEvent, ChatRequest, ProviderType } from '@infinia/v2-protocol'

// S-06 上游错误码表 / R5 / R7 / R9 over the AI SDK transport (2026-12-03 改):
// non-2xx, network failures, in-stream errors, abort and streams without a
// finish frame keep the exact codes and redaction the table defines.

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

const OK_OPENAI = SSE([
  '{"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

function openAiPort(responses: Parameters<typeof scriptedFetch>[0], maxAttempts?: number) {
  const { fetcher, calls } = scriptedFetch(responses)
  const chatPort = createChatPort(
    { providerType: 'openai-compatible', apiKey: 'sk-super-secret', model: 'gpt-4o' },
    { fetch: fetcher, ...(maxAttempts !== undefined ? { maxAttempts } : {}) },
  )
  return { chatPort, calls }
}

async function drain(iterable: AsyncIterable<ChatEvent>): Promise<{ events: ChatEvent[]; error: unknown }> {
  const events: ChatEvent[] = []
  try {
    for await (const event of iterable) events.push(event)
    return { events, error: null }
  } catch (caught) {
    return { events, error: caught }
  }
}

describe('upstream error classification over the AI SDK transport', () => {
  it('E4: classifies a 401 as UPSTREAM_AUTH_FAILED without retry', async () => {
    const { chatPort, calls } = openAiPort(
      [
        {
          status: 401,
          body: '{"error":{"message":"Incorrect API key provided","type":"invalid_request_error","code":"invalid_api_key"}}',
        },
      ],
      3,
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_AUTH_FAILED')
    expect((error as UpstreamError).retryable).toBe(false)
    expect(calls.length).toBe(1)
  })

  it('E14a: redacts the API key from provider error messages', async () => {
    const { chatPort } = openAiPort(
      [
        {
          status: 401,
          body: '{"error":{"message":"Incorrect API key provided: sk-super-secret","type":"invalid_request_error"}}',
        },
      ],
      1,
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect((error as UpstreamError).message).not.toContain('sk-super-secret')
    expect((error as UpstreamError).message).toContain('***')
  })

  it('E14b: redacts the API key from a rejected fetch (network failure)', async () => {
    const { fetcher, calls } = scriptedFetch([])
    const failing: typeof fetcher = async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body, atMs: 0 })
      throw new TypeError(`request to ${url} failed (apiKey=sk-super-secret)`)
    }
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-super-secret', model: 'gpt-4o' },
      { fetch: failing, maxAttempts: 1 },
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect((error as UpstreamError).retryable).toBe(true)
    expect((error as UpstreamError).message).not.toContain('sk-super-secret')
    expect(calls.length).toBe(1)
  })

  it('E7: classifies an Anthropic 429 with Retry-After', async () => {
    const { fetcher, calls } = scriptedFetch([
      {
        status: 429,
        headers: { 'retry-after': '2' },
        body: '{"type":"error","error":{"type":"rate_limit_error","message":"Number of request tokens has exceeded your per-minute rate limit"}}',
      },
    ])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, maxAttempts: 1 },
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_RATE_LIMITED')
    expect((error as UpstreamError).retryable).toBe(true)
    expect((error as UpstreamError).retryAfterMs).toBe(2000)
    expect(calls.length).toBe(1)
  })

  it('E8: classifies an Anthropic prompt-too-long as UPSTREAM_CONTEXT_OVERFLOW', async () => {
    const { fetcher, calls } = scriptedFetch([
      {
        status: 400,
        body: '{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 238615 tokens > 200000 maximum"}}',
      },
    ])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, maxAttempts: 3 },
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_CONTEXT_OVERFLOW')
    expect((error as UpstreamError).retryable).toBe(false)
    expect(calls.length).toBe(1)
  })

  it('E11: classifies a Gemini 429 RESOURCE_EXHAUSTED as UPSTREAM_RATE_LIMITED', async () => {
    const { fetcher, calls } = scriptedFetch([
      {
        status: 429,
        body: '{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}',
      },
    ])
    const chatPort = createChatPort(
      { providerType: 'gemini', apiKey: 'gk-test', model: 'gemini-2.0-flash' },
      { fetch: fetcher, maxAttempts: 1 },
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_RATE_LIMITED')
    expect((error as UpstreamError).retryable).toBe(true)
    expect(calls.length).toBe(1)
  })

  it('E16: never retries after an event was yielded, even on a retryable in-stream failure', async () => {
    const body =
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n' +
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n'
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, maxAttempts: 3 },
    )
    const { events, error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(events).toEqual([{ type: 'text.delta', delta: 'Hello' }])
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect((error as UpstreamError).retryable).toBe(true)
    expect(calls.length).toBe(1)
  })

  it('retries a 5xx before any event was yielded (the retry policy drives it)', async () => {
    let attempts = 0
    const { fetcher, calls } = scriptedFetch([
      { status: 500, body: '{"error":{"message":"down"}}' },
      { status: 500, body: '{"error":{"message":"down"}}' },
    ])
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      {
        maxAttempts: 2,
        fetch: async (url, init) => {
          attempts += 1
          return fetcher(url, init)
        },
      },
    )
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect((error as UpstreamError).retryable).toBe(true)
    // maxAttempts 2 → exactly two requests, then the classified error.
    expect(calls.length).toBe(2)
    expect(attempts).toBe(2)
  })

  it('waits at least the Retry-After before the backoff retry', async () => {
    const { fetcher, calls } = scriptedFetch([
      { status: 429, headers: { 'retry-after': '1' }, body: '{"error":{"message":"slow down"}}' },
      { status: 200, body: OK_OPENAI },
    ])
    const startedAt = Date.now()
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      { fetch: fetcher, maxAttempts: 2, baseDelayMs: 10 },
    )
    const { events, error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
    expect(calls.length).toBe(2)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1000)
  })

  it('R9: stops iterating when the signal aborts mid-stream and yields no finish', async () => {
    const chunks: string[] = []
    for (let i = 0; i < 50; i += 1) {
      chunks.push(`{"choices":[{"index":0,"delta":{"content":"chunk ${i}"},"finish_reason":null}]}`)
    }
    chunks.push('{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}', '[DONE]')
    const body = SSE(chunks)
    const { fetcher } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      { fetch: fetcher },
    )
    const controller = new AbortController()
    const iterator = chatPort.stream(REQUEST, controller.signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(first.value?.type).toBe('text.delta')
    controller.abort()
    const tail: ChatEvent[] = [{ ...(first.value as ChatEvent) }]
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) break
      tail.push(next.value)
    }
    // No finish event after the abort; iteration just ends (R9).
    expect(tail.some((event) => event.type === 'finish')).toBe(false)
  })

  it('still ends with exactly one finish when the stream never sends one', async () => {
    // A valid but truncated stream: text only, then [DONE] without finish_reason.
    const body = SSE(['{"choices":[{"index":0,"delta":{"content":"only"},"finish_reason":null}]}', '[DONE]'])
    const { chatPort } = openAiPort([{ status: 200, body }])
    const { events } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    const finishes = events.filter((event) => event.type === 'finish')
    expect(finishes).toEqual([{ type: 'finish', reason: 'stop' }])
    expect(events[0]).toEqual({ type: 'text.delta', delta: 'only' })
  })

  it('rejects an unknown provider type with INVALID_PROVIDER_TYPE', () => {
    const { fetcher } = scriptedFetch([{ status: 200, body: '' }])
    expect(() =>
      createChatPort(
        // The resource schema limits providerType, but dispatch must stay defensive.
        { providerType: 'unknown-vendor' as ProviderType, apiKey: 'k', model: 'm' },
        { fetch: fetcher },
      ),
    ).toThrow(/INVALID_PROVIDER_TYPE/)
  })
})

// S-06 R18 (2026-12-04 补): terminal business errors. Quota/balance codes and
// HTTP 200 `success:false` bodies are never retried — a non-retryable
// UPSTREAM_PROVIDER_FAILED with the vendor message preserved ends the turn.

const QUOTA_EXHAUSTED = {
  status: 429,
  body: '{"error":{"message":"You exceeded your current quota","type":"insufficient_quota","code":"insufficient_quota"}}',
}

describe('terminal business errors (R18)', () => {
  it('E38: never retries a 429 whose payload carries insufficient_quota', async () => {
    const { chatPort, calls } = openAiPort([QUOTA_EXHAUSTED], 3)
    const { error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    const upstream = error as UpstreamError
    // The business code outranks the HTTP status: no UPSTREAM_RATE_LIMITED, no retry.
    expect(upstream.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(upstream.retryable).toBe(false)
    expect(upstream.message).toContain('You exceeded your current quota')
    expect(calls.length).toBe(1)
  })

  it('E39: an HTTP 200 success:false JSON body is a terminal failure, not a silent empty turn', async () => {
    const { chatPort, calls } = openAiPort(
      [{ status: 200, headers: { 'content-type': 'application/json' }, body: '{"success":false,"message":"no balance"}' }],
      3,
    )
    const { events, error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    const upstream = error as UpstreamError
    expect(upstream.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(upstream.retryable).toBe(false)
    expect(upstream.message).toContain('no balance')
    expect(events).toEqual([])
    expect(calls.length).toBe(1)
  })

  it('E40: an in-stream error frame with a business code is terminal after a prelude', async () => {
    const body =
      'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n' +
      'event: error\ndata: {"type":"error","error":{"type":"insufficient_quota","message":"quota exceeded"}}\n\n'
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, maxAttempts: 3, baseDelayMs: 0 },
    )
    const { events, error } = await drain(chatPort.stream(REQUEST, new AbortController().signal))
    expect(error).toBeInstanceOf(UpstreamError)
    const upstream = error as UpstreamError
    expect(upstream.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(upstream.retryable).toBe(false)
    expect(upstream.message).toContain('quota exceeded')
    expect(events).toEqual([])
    expect(calls.length).toBe(1)
  })
})
