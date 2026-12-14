import { afterEach, describe, expect, it, vi } from 'vitest'

import { FakeClock } from '@infinia/v2-protocol'

import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import type { FetchLike } from './fetch-like.js'
import { UpstreamError } from './errors.js'
import { createChatPort } from './index.js'
import { backoffDelay, DEFAULT_RETRY_OPTIONS } from './retry.js'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

// S-06 E12/E13/E16: backoff with fake timers, non-retryable overflow,
// mid-stream failure is never retried (R6). Rewritten (2026-12-03 改) onto
// `createChatPort` after the per-vendor factories moved into the AI SDK port;
// the behavioural cases are unchanged.

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

const OK_BODY = SSE([
  '{"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

const RATE_LIMITED = {
  status: 429,
  body: '{"error":{"message":"Rate limit reached","type":"rate_limit_error","code":"rate_limit_exceeded"}}',
}

/** Flush microtasks until a condition holds (or give up after 200 rounds). */
async function waitUntil(condition: () => boolean): Promise<void> {
  for (let round = 0; round < 200 && !condition(); round += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

/** Drain, keeping events yielded before a throw. */
async function drainPartial(iterable: AsyncIterable<ChatEvent>): Promise<{ events: ChatEvent[]; error: unknown }> {
  const events: ChatEvent[] = []
  try {
    for await (const event of iterable) events.push(event)
    return { events, error: null }
  } catch (caught) {
    return { events, error: caught }
  }
}

function openAiPort(
  fetcher: Parameters<typeof createChatPort>[1]['fetch'],
  clock: FakeClock,
  options: { maxAttempts?: number; idleTimeoutMs?: number } = {},
) {
  return createChatPort(
    { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
    {
      fetch: fetcher,
      clock,
      jitter: () => 0.5,
      ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
      ...(options.idleTimeoutMs !== undefined ? { idleTimeoutMs: options.idleTimeoutMs } : {}),
    },
  )
}

describe('retry with exponential backoff', () => {
  it('E12: backs off 500ms then 1000ms (no jitter offset) on rate limits', async () => {
    const clock = new FakeClock(0)
    const { fetcher, calls } = scriptedFetch([RATE_LIMITED, RATE_LIMITED, { status: 200, body: OK_BODY }], () =>
      clock.now(),
    )
    // R16: the idle watchdog is disabled here so pendingTimerCount() tracks
    // only the backoff sleeps this test advances.
    const port = openAiPort(fetcher, clock, { maxAttempts: 3, idleTimeoutMs: 0 })
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    await waitUntil(() => calls.length === 1 && clock.pendingTimerCount() === 1)
    expect(calls.map((call) => call.atMs)).toEqual([0])
    clock.advance(500)
    await waitUntil(() => calls.length === 2 && clock.pendingTimerCount() === 1)
    clock.advance(1000)
    await waitUntil(() => calls.length === 3)
    expect(calls.map((call) => call.atMs)).toEqual([0, 500, 1500])
    const events = [(await first).value]
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) break
      events.push(next.value)
    }
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
  })

  it('E12b: ±20% jitter, Retry-After floor, maxDelayMs cap', () => {
    const options = DEFAULT_RETRY_OPTIONS
    expect(backoffDelay(options, 1, 0, undefined)).toBe(400)
    expect(backoffDelay(options, 1, 0.5, undefined)).toBe(500)
    expect(backoffDelay(options, 1, 1, undefined)).toBe(600)
    expect(backoffDelay(options, 1, 0.5, 2000)).toBe(2000)
    expect(backoffDelay(options, 1, 0, 2000)).toBe(2000)
    expect(backoffDelay(options, 8, 0.5, undefined)).toBe(options.maxDelayMs)
    expect(backoffDelay(options, 8, 0, 999_999)).toBe(options.maxDelayMs)
  })

  it('E13: does not retry a context overflow even with attempts left', async () => {
    const clock = new FakeClock(0)
    const { fetcher, calls } = scriptedFetch(
      [
        {
          status: 400,
          body: '{"error":{"message":"This model maximum context length is 8192 tokens","type":"invalid_request_error","code":"context_length_exceeded"}}',
        },
      ],
      () => clock.now(),
    )
    const port = openAiPort(fetcher, clock)
    const error = await collectEvents(port.stream(REQUEST, new AbortController().signal)).then(
      () => null,
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_CONTEXT_OVERFLOW')
    expect(calls.length).toBe(1)
  })

  it('E16: never retries after an event was yielded, even on a retryable failure', async () => {
    const body =
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n' +
      'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n'
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const clock = new FakeClock(0)
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, clock, jitter: () => 0.5, maxAttempts: 3 },
    )
    const outcome = await drainPartial(port.stream(REQUEST, new AbortController().signal))
    expect(outcome.events).toEqual([{ type: 'text.delta', delta: 'Hello' }])
    expect(outcome.error).toBeInstanceOf(UpstreamError)
    expect((outcome.error as UpstreamError).code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect((outcome.error as UpstreamError).retryable).toBe(true)
    expect(calls.length).toBe(1)
  })

  it('E12c: exhausts maxAttempts and throws the classified rate-limit error', async () => {
    const clock = new FakeClock(0)
    const { fetcher, calls } = scriptedFetch([RATE_LIMITED], () => clock.now())
    // R16: watchdog disabled (see E12) so pendingTimerCount() counts backoff sleeps.
    const port = openAiPort(fetcher, clock, { maxAttempts: 3, idleTimeoutMs: 0 })
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const failure = iterator.next().then(
      () => null,
      (caught: unknown) => caught,
    )
    await waitUntil(() => calls.length === 1 && clock.pendingTimerCount() === 1)
    clock.advance(500)
    await waitUntil(() => calls.length === 2 && clock.pendingTimerCount() === 1)
    clock.advance(1000)
    await waitUntil(() => calls.length === 3)
    const error = await failure
    expect(error).toBeInstanceOf(UpstreamError)
    expect((error as UpstreamError).code).toBe('UPSTREAM_RATE_LIMITED')
    expect(calls.length).toBe(3)
  })
})

// S-06 R16 (2026-12-04 补): the idle watchdog. The watchdog arms a per-read
// timer on the injected clock (vitest fake timers here), aborts the attempt
// and raises a retryable UPSTREAM_PROVIDER_FAILED when no part arrives for
// `idleTimeoutMs`; each retry widens the window by 30s; a user abort is never
// converted into a timeout. The stalled attempts use `ReadableStream` bodies
// that emit their frames and never close — a finite body would end at EOF and
// look like an empty completion instead of a stall.

const MESSAGE_START_FRAME =
  'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n'

const BLOCK_START_FRAME =
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n'

const HELLO_DELTA_FRAME =
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}\n\n'

const ANTHROPIC_OK =
  BLOCK_START_FRAME +
  HELLO_DELTA_FRAME +
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n' +
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}\n\n' +
  'event: message_stop\ndata: {"type":"message_stop"}\n\n'

/** A fetch returning a 200 SSE body that emits `frames` and then stalls forever. */
function stallingFetch(frames: readonly string[]): FetchLike {
  const encoder = new TextEncoder()
  return async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame))
        // Never closes: the provider stalls here (R16).
      },
    })
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
}

/** The first `stallAttempts` attempts stall on `stallFrames`; the rest replay the scripted OK body. */
function stallThenScripted(stallFrames: readonly string[], okBody: string, stallAttempts = 1): {
  fetcher: FetchLike
  calls: { count: number }
} {
  const scripted = scriptedFetch([{ status: 200, body: okBody }])
  const calls = { count: 0 }
  let attempt = 0
  const stall = stallingFetch(stallFrames)
  const fetcher: FetchLike = async (url, init) => {
    attempt += 1
    calls.count = attempt
    if (attempt <= stallAttempts) return stall(url, init)
    return scripted.fetcher(url, init)
  }
  return { fetcher, calls }
}

/** Every attempt stalls on `stallFrames`; `calls.count` tracks physical requests. */
function alwaysStalling(stallFrames: readonly string[]): { fetcher: FetchLike; calls: { count: number } } {
  const calls = { count: 0 }
  const stall = stallingFetch(stallFrames)
  const fetcher: FetchLike = async (url, init) => {
    calls.count += 1
    return stall(url, init)
  }
  return { fetcher, calls }
}

/** Consume from an already-pending `first` read, keeping any thrown error. */
async function drainFrom(
  iterator: AsyncIterator<ChatEvent>,
  first: Promise<IteratorResult<ChatEvent>>,
): Promise<{ events: ChatEvent[]; error: unknown }> {
  const events: ChatEvent[] = []
  try {
    const head = await first
    if (!head.done) events.push(head.value)
    for (;;) {
      const next = await iterator.next()
      if (next.done === true) break
      events.push(next.value)
    }
    return { events, error: null }
  } catch (caught) {
    return { events, error: caught }
  }
}

describe('stream idle timeout (R16)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('E30: retries when the watchdog fires on a stalled prelude', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { fetcher, calls } = stallThenScripted([MESSAGE_START_FRAME], ANTHROPIC_OK)
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 1_000 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    // Flush the request chain first so the watchdog timer is armed at fake
    // time 0 (its due time must not drift into the first advance).
    await waitUntil(() => calls.count === 1)
    await vi.advanceTimersByTimeAsync(1_000) // watchdog #1 fires, backoff armed at +500ms
    await vi.advanceTimersByTimeAsync(500) // backoff fires → second request
    await waitUntil(() => calls.count === 2)
    const outcome = await drainFrom(iterator, first)
    expect(calls.count).toBe(2)
    expect(outcome.error).toBeNull()
    expect(outcome.events).toEqual([
      { type: 'text.delta', delta: 'Hello' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E31: fails the turn without retry when the stall follows committed output', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { fetcher, calls } = alwaysStalling([
      MESSAGE_START_FRAME,
      BLOCK_START_FRAME,
      HELLO_DELTA_FRAME,
    ])
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 1_000 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    await waitUntil(() => calls.count === 1)
    const head = await first // the non-empty delta was already yielded
    expect(head.done).toBe(false)
    // Start the next read first so its watchdog arms at the current fake time,
    // then advance: the watchdog fires after the commit and no retry starts.
    const outcomePromise = drainFrom(iterator, first)
    await vi.advanceTimersByTimeAsync(1_000) // watchdog fires after the commit
    await vi.advanceTimersByTimeAsync(2_000) // any retry would have started here
    const outcome = await outcomePromise
    expect(calls.count).toBe(1)
    expect(outcome.events).toEqual([{ type: 'text.delta', delta: 'Hello' }])
    expect(outcome.error).toBeInstanceOf(UpstreamError)
    const upstream = outcome.error as UpstreamError
    expect(upstream.code).toBe('UPSTREAM_PROVIDER_FAILED')
    expect(upstream.retryable).toBe(true)
    expect(upstream.message).toMatch(/stalled/i)
  })

  it('E32: widens the idle window by 30s after each retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { fetcher, calls } = stallThenScripted([MESSAGE_START_FRAME], ANTHROPIC_OK, 2)
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 1_000 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    // Flush the request chain first (see E30) so watchdog #1 comes due at 1000.
    await waitUntil(() => calls.count === 1)
    await vi.advanceTimersByTimeAsync(1_000) // watchdog #1 (base window 1000ms)
    await vi.advanceTimersByTimeAsync(500) // backoff → attempt 2 at t=1500, window 31_000ms
    await waitUntil(() => calls.count === 2)
    await vi.advanceTimersByTimeAsync(1_000) // 1000ms into attempt 2: base window would fire
    expect(calls.count).toBe(2) // …but the widened window has not
    // Start draining before the retry fires so the read's rejection always has
    // a handler attached (no unhandled-rejection noise from fake-timer ticks).
    const outcomePromise = drainFrom(iterator, first)
    await vi.advanceTimersByTimeAsync(31_000) // t≥1500+31_000 → watchdog #2 fires
    await vi.advanceTimersByTimeAsync(500) // backoff → attempt 3 succeeds
    await waitUntil(() => calls.count === 3)
    const outcome = await outcomePromise
    expect(calls.count).toBe(3)
    expect(outcome.error).toBeNull()
    expect(outcome.events).toEqual([
      { type: 'text.delta', delta: 'Hello' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E33: a user abort during the stall ends the stream without a timeout error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { fetcher, calls } = alwaysStalling([MESSAGE_START_FRAME])
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 1_000 },
    )
    const controller = new AbortController()
    const iterator = port.stream(REQUEST, controller.signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    await waitUntil(() => calls.count === 1)
    controller.abort()
    const outcome = await drainFrom(iterator, first)
    expect(outcome.error).toBeNull()
    expect(outcome.events).toEqual([])
    await vi.advanceTimersByTimeAsync(2_000) // the aborted read must not time out
    expect(calls.count).toBe(1)
  })
})

// S-06 R17/R18 (2026-12-04 补): prelude staging widens the R6 retry boundary
// to "nothing committed"; an empty `stop` completion is retried exactly once.
// E34 stalls the first attempt after a staged empty delta (watchdog failure);
// the equivalent in-stream `overloaded_error` failure retries identically,
// but the installed SDK can nondeterministically replace that frame with a
// wrapped non-retryable error (2026-12-04 measured), so the example stalls.

const PRELUDE_EMPTY_DELTA_STALL = [
  MESSAGE_START_FRAME,
  BLOCK_START_FRAME,
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":""}}\n\n',
]

const EMPTY_OPENAI_STOP = SSE([
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

const EMPTY_OPENAI_LENGTH = SSE([
  '{"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}',
  '[DONE]',
])

describe('prelude staging and empty completion (R17/R18)', () => {
  it('E34: retries after staged prelude and leaks nothing from the failed attempt', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { fetcher, calls } = stallThenScripted(PRELUDE_EMPTY_DELTA_STALL, ANTHROPIC_OK)
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'ak-test', model: 'claude-sonnet-4-5' },
      { fetch: fetcher, jitter: () => 0.5, maxAttempts: 2, idleTimeoutMs: 1_000 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    // Flush the request chain first (see E30) so watchdog #1 comes due at 1000.
    await waitUntil(() => calls.count === 1)
    await vi.advanceTimersByTimeAsync(1_000) // watchdog fires over the staged prelude
    await vi.advanceTimersByTimeAsync(500) // backoff fires → second request
    await waitUntil(() => calls.count === 2)
    const outcome = await drainFrom(iterator, first)
    expect(calls.count).toBe(2)
    expect(outcome.error).toBeNull()
    // Only the second attempt's events surface: the staged empty delta and the
    // attempt-scoped usage of the failed attempt are dropped, never leaked.
    expect(outcome.events).toEqual([
      { type: 'text.delta', delta: 'Hello' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E35: a second empty stop completion ends the turn as finish stop after one retry', async () => {
    const clock = new FakeClock(0)
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: EMPTY_OPENAI_STOP }], () => clock.now())
    const port = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      // R16: watchdog disabled so pendingTimerCount() tracks only the backoff sleep.
      { fetch: fetcher, clock, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 0 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    await waitUntil(() => calls.length === 1 && clock.pendingTimerCount() === 1)
    clock.advance(500)
    const outcome = await drainFrom(iterator, first)
    expect(calls.length).toBe(2) // retried once, the third scripted attempt is never requested
    expect(outcome.error).toBeNull()
    expect(outcome.events).toEqual([{ type: 'finish', reason: 'stop' }])
  })

  it('E36: recovers with real output when the retry after an empty completion succeeds', async () => {
    const clock = new FakeClock(0)
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: EMPTY_OPENAI_STOP }, { status: 200, body: OK_BODY }], () =>
      clock.now(),
    )
    const port = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      // R16: watchdog disabled so pendingTimerCount() tracks only the backoff sleep.
      { fetch: fetcher, clock, jitter: () => 0.5, maxAttempts: 3, idleTimeoutMs: 0 },
    )
    const iterator = port.stream(REQUEST, new AbortController().signal)[Symbol.asyncIterator]()
    const first = iterator.next()
    await waitUntil(() => calls.length === 1 && clock.pendingTimerCount() === 1)
    clock.advance(500)
    const outcome = await drainFrom(iterator, first)
    expect(calls.length).toBe(2)
    expect(outcome.error).toBeNull()
    expect(outcome.events).toEqual([
      { type: 'text.delta', delta: 'ok' },
      { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('E37: does not spend the empty-completion retry when the finish reason is length', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: EMPTY_OPENAI_LENGTH }])
    const port = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      { fetch: fetcher, maxAttempts: 3 },
    )
    const events = await collectEvents(port.stream(REQUEST, new AbortController().signal))
    expect(calls.length).toBe(1)
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'length' })
  })
})
