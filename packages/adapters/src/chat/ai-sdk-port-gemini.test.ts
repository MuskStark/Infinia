import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch, SSE } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatEvent, ChatRequest } from '@infinia/v2-protocol'

// S-06 E9/E10/R1-gemini equivalents over the AI SDK transport (2026-12-03 改):
// raw Gemini generateContent SSE replayed through the injected fetch; the
// outgoing request is asserted against the vendor shape (x-goog-api-key,
// contents/parts, functionCall/functionResponse, generationConfig).

const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

describe('gemini over the AI SDK transport', () => {
  it('E9: assembles a plain text stream with usage and finish', async () => {
    const body = SSE([
      '{"candidates":[{"content":{"parts":[{"text":"Hel"}],"role":"model"},"index":0}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":1}}',
      '{"candidates":[{"content":{"parts":[{"text":"lo"}],"role":"model"},"index":0}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":2}}',
      '{"candidates":[{"content":{"role":"model"},"finishReason":"STOP","index":0}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":2}}',
    ])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'gemini', apiKey: 'gk-test', model: 'gemini-2.0-flash' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const expected: ChatEvent[] = [
      { type: 'text.delta', delta: 'Hel' },
      { type: 'text.delta', delta: 'lo' },
      { type: 'usage', usage: { inputTokens: 4, outputTokens: 2 } },
      { type: 'finish', reason: 'stop' },
    ]
    expect(events).toEqual(expected)
    expect(calls[0]?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse',
    )
    expect(calls[0]?.headers['x-goog-api-key']).toBe('gk-test')
    expect(calls[0]?.body).not.toContain('gk-test')
  })

  it('E10: maps `thought` parts to reasoning.delta and functionCall to tool_call events', async () => {
    const body = SSE([
      '{"candidates":[{"content":{"parts":[{"text":"checking","thought":true}],"role":"model"}}]}',
      '{"candidates":[{"content":{"parts":[{"text":"Let me check."}],"role":"model"}}]}',
      '{"candidates":[{"content":{"parts":[{"functionCall":{"name":"get_weather","args":{"location":"SF"}}}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":12,"candidatesTokenCount":9}}',
    ])
    const { fetcher } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'gemini', apiKey: 'gk-test', model: 'gemini-2.0-flash' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(REQUEST, new AbortController().signal))
    const begin = events.find((event) => event.type === 'tool_call.begin')
    const deltas = events.flatMap((event) => (event.type === 'tool_call.delta' ? [event.argumentsDelta] : []))
    expect(events[0]).toEqual({ type: 'reasoning.delta', delta: 'checking' })
    expect(events[1]).toEqual({ type: 'text.delta', delta: 'Let me check.' })
    expect(begin?.type === 'tool_call.begin' && begin.name).toBe('get_weather')
    expect(JSON.parse(deltas.join(''))).toEqual({ location: 'SF' })
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'tool_calls' })
  })

  it('sends systemInstruction, inline images, functionDeclarations and functionResponse history in the vendor shape', async () => {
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
      tools: [
        {
          name: 'get_weather',
          description: 'd',
          // Gemini takes the OpenAPI subset; the provider omits empty-object
          // root schemas, so the fixture carries a real property.
          parameters: { type: 'object', properties: { location: { type: 'string' } }, required: ['location'] },
        },
      ],
      temperature: 0.3,
      maxOutputTokens: 256,
    }
    const body = SSE([
      '{"candidates":[{"content":{"parts":[{"text":"ok"}],"role":"model"},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":3,"candidatesTokenCount":1}}',
    ])
    const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
    const chatPort = createChatPort(
      { providerType: 'gemini', apiKey: 'gk-test', model: 'gemini-2.0-flash' },
      { fetch: fetcher },
    )
    const events = await collectEvents(chatPort.stream(request, new AbortController().signal))
    expect(events.at(-1)).toEqual({ type: 'finish', reason: 'stop' })

    const outgoing = JSON.parse(calls[0]?.body ?? '{}') as {
      contents?: Array<{ role: string; parts: Array<Record<string, unknown>> }>
      systemInstruction?: { parts: Array<{ text: string }> }
      tools?: Array<{ functionDeclarations: Array<Record<string, unknown>> }>
      generationConfig?: Record<string, unknown>
    }
    expect(outgoing['systemInstruction']).toEqual({ parts: [{ text: 'sys' }] })
    expect(outgoing['tools']).toEqual([
      {
        functionDeclarations: [
          {
            name: 'get_weather',
            description: 'd',
            parameters: { type: 'object', properties: { location: { type: 'string' } }, required: ['location'] },
          },
        ],
      },
    ])
    expect(outgoing['generationConfig']).toMatchObject({ temperature: 0.3, maxOutputTokens: 256 })
    const contents = outgoing['contents'] ?? []
    // user text + image
    expect(contents[0]).toEqual({
      role: 'user',
      parts: [{ text: '看图' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }],
    })
    // assistant tool call → model functionCall (the id travels along when supported)
    expect(contents[1]?.role).toBe('model')
    const callParts = contents[1]?.parts ?? []
    expect(callParts[0]?.['functionCall']).toMatchObject({ name: 'get_weather', args: { loc: 'SF' } })
    // Tool result → user turn: the functionResponse carries the joined text,
    // the image travels as a sibling inlineData part with the SDK's note text.
    const responseParts = contents[2]?.parts ?? []
    expect(responseParts).toHaveLength(3)
    const functionResponse = responseParts[0]?.['functionResponse'] as {
      name: string
      response: { content: string }
    }
    expect(functionResponse?.name).toBe('get_weather')
    expect(functionResponse?.response?.content).toContain('20C')
    expect(responseParts[1]?.['inlineData']).toEqual({ mimeType: 'image/jpeg', data: 'BBBB' })
  })
})
