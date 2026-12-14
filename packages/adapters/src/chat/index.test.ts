import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatRequest } from '@infinia/v2-protocol'

// S-06 接口: createChatPort dispatches on providerType; unknown types fail fast.

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

const OK_BODY = SSE([
  '{"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

describe('createChatPort dispatch', () => {
  it('builds a working port for each provider type', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: OK_BODY }])
    const port = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' },
      { fetch: fetcher },
    )
    const events = await collectEvents(port.stream(REQUEST, new AbortController().signal))
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })
    expect(calls[0]?.url).toContain('/chat/completions')

    for (const providerType of ['anthropic', 'gemini'] as const) {
      const { fetcher: failing } = scriptedFetch([
        { status: 500, body: '{"error":{"message":"down"}}' },
      ])
      const typed = createChatPort({ providerType, apiKey: 'k', model: 'm' }, { fetch: failing, maxAttempts: 1 })
      const error = await collectEvents(typed.stream(REQUEST, new AbortController().signal)).then(
        () => null,
        (caught: unknown) => caught,
      )
      expect((error as Error).name).toBe('UpstreamError')
    }
  })

  it('rejects an unknown provider type with INVALID_PROVIDER_TYPE', () => {
    expect(() =>
      createChatPort(
        // The resource schema limits providerType, but dispatch must stay defensive.
        { providerType: 'unknown-vendor' as 'anthropic', apiKey: 'k', model: 'm' },
        { fetch: async () => new Response('', { status: 200 }) },
      ),
    ).toThrow(/INVALID_PROVIDER_TYPE/)
  })
})
