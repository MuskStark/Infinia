import { describe, expect, it } from 'vitest'

import { createChatPort } from './index.js'
import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import { listProviderModels } from './list-models.js'

/**
 * Custom provider headers (S-06 R25〔2026-12-04 补〕, E57; HTTP contract S-15
 * R48): the provider's `headers` ride as `extraHeaders` on EVERY upstream
 * request for that provider — chat streams and model listings alike — without
 * ever overriding the adapter-constructed `Authorization`/`Content-Type`
 * (case-insensitive) and without appearing in any log or error message.
 */

const OPENAI_FRAMES = SSE([
  '{"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{"content":"Hi"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

const ANTHROPIC_FRAMES = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
].join('')

const CHAT_REQUEST = {
  messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }],
}

describe('chat port extraHeaders (S-06 R25/E57)', () => {
  it('merges the custom header into the chat request next to the auth header', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: OPENAI_FRAMES }])
    const port = createChatPort(
      { providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o', extraHeaders: { 'X-Gateway-Token': 'tok' } },
      { fetch: fetcher },
    )
    await collectEvents(port.stream(CHAT_REQUEST, new AbortController().signal))
    expect(calls[0]?.headers['X-Gateway-Token']).toBe('tok')
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test')
  })

  it('never lets a custom header override Authorization or Content-Type (case-insensitive)', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: OPENAI_FRAMES }])
    const port = createChatPort(
      {
        providerType: 'openai-compatible',
        apiKey: 'sk-test',
        model: 'gpt-4o',
        extraHeaders: { authorization: 'Bearer forged', 'Content-Type': 'text/plain', 'X-Ok': '1' },
      },
      { fetch: fetcher },
    )
    await collectEvents(port.stream(CHAT_REQUEST, new AbortController().signal))
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test')
    expect(calls[0]?.headers['content-type']).toBe('application/json')
    expect(calls[0]?.headers['X-Ok']).toBe('1')
    // The forged values appear nowhere in the recorded requests.
    expect(JSON.stringify(calls)).not.toContain('forged')
    expect(JSON.stringify(calls)).not.toContain('text/plain')
  })

  it('absent extraHeaders leave the request headers unchanged', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: OPENAI_FRAMES }])
    const port = createChatPort({ providerType: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o' }, { fetch: fetcher })
    await collectEvents(port.stream(CHAT_REQUEST, new AbortController().signal))
    expect(Object.keys(calls[0]?.headers ?? {})).toEqual(expect.not.arrayContaining(['X-Gateway-Token']))
  })

  it('reaches the anthropic wire too (chat)', async () => {
    const { fetcher, calls } = scriptedFetch([
      { status: 200, headers: { 'content-type': 'text/event-stream' }, body: ANTHROPIC_FRAMES },
    ])
    const port = createChatPort(
      { providerType: 'anthropic', apiKey: 'sk-ant', model: 'claude-x', extraHeaders: { 'X-Gateway-Token': 'tok' } },
      { fetch: fetcher },
    )
    const events = await collectEvents(port.stream(CHAT_REQUEST, new AbortController().signal))
    expect(events.at(-1)?.type).toBe('finish')
    expect(calls[0]?.headers['X-Gateway-Token']).toBe('tok')
    expect(calls[0]?.headers['x-api-key']).toBe('sk-ant')
  })
})

describe('listProviderModels extraHeaders (S-06 R25/E57)', () => {
  it('the listing request carries the custom header next to the vendor auth', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: JSON.stringify({ data: [{ id: 'm-1' }] }) }])
    const models = await listProviderModels(
      { providerType: 'anthropic', apiKey: 'sk-ant', extraHeaders: { 'X-Gateway-Token': 'tok' } },
      fetcher,
      new AbortController().signal,
    )
    expect(models.map((model) => model.id)).toEqual(['m-1'])
    expect(calls[0]?.headers['X-Gateway-Token']).toBe('tok')
    expect(calls[0]?.headers['x-api-key']).toBe('sk-ant')
    expect(calls[0]?.headers['anthropic-version']).toBeDefined()
  })

  it('a custom header may not forge the listing auth either', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: JSON.stringify({ data: [] }) }])
    await listProviderModels(
      { providerType: 'openai-compatible', apiKey: 'sk-test', extraHeaders: { authorization: 'Bearer forged' } },
      fetcher,
      new AbortController().signal,
    )
    expect(calls[0]?.headers['authorization']).toBe('Bearer sk-test')
  })
})
