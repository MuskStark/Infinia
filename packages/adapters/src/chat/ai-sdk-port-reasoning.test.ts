import { describe, expect, it } from 'vitest'

import { collectEvents, scriptedFetch, SSE, type RecordedCall } from './fixtures.js'
import { createChatPort } from './index.js'
import type { ChatRequest, ReasoningEffort } from '@infinia/v2-protocol'

// S-06 E43–E48 (R20/R21): the request-level `reasoning.effort` projection to
// each vendor's thinking/effort field and the named `compat` body rules, all
// asserted against the serialized request body the injected fetch receives.
// Option names verified against the installed SDKs (2026-12-04):
// @ai-sdk/openai-compatible 2.0.58 (`reasoningEffort` → top-level
// `reasoning_effort`), @ai-sdk/anthropic 3.0.81 (`thinking.{type,budgetTokens}`
// → `thinking.{type,budget_tokens}`), @ai-sdk/google 3.0.152
// (`thinkingConfig.thinkingBudget` → `generationConfig.thinkingConfig`).

const USER: ChatRequest['messages'] = [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]

const OK_OPENAI = SSE([
  '{"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
  '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  '[DONE]',
])

const OK_ANTHROPIC = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":1}}}',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":2}}',
  'event: message_stop\ndata: {"type":"message_stop"}',
]
  .map((frame) => `${frame}\n\n`)
  .join('')

const OK_GEMINI = SSE([
  '{"candidates":[{"content":{"parts":[{"text":"ok"}],"role":"model"},"index":0}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":2}}',
])

type Outgoing = Record<string, unknown>

/** Stream one request against its provider type and return the outgoing body JSON. */
async function outgoingBody(providerType: 'openai-compatible' | 'anthropic' | 'gemini', request: ChatRequest): Promise<{ body: Outgoing; calls: readonly RecordedCall[] }> {
  const body = providerType === 'openai-compatible' ? OK_OPENAI : providerType === 'anthropic' ? OK_ANTHROPIC : OK_GEMINI
  const { fetcher, calls } = scriptedFetch([{ status: 200, body }])
  const chatPort = createChatPort({ providerType, apiKey: 'k-test', model: 'm-test' }, { fetch: fetcher })
  await collectEvents(chatPort.stream(request, new AbortController().signal))
  const raw = calls[0]?.body ?? '{}'
  return { body: JSON.parse(raw) as Outgoing, calls }
}

describe('E43: reasoning effort → openai-compatible reasoning_effort (R20)', () => {
  for (const effort of ['minimal', 'low', 'medium', 'high'] as const) {
    it(`projects effort "${effort}" to the top-level reasoning_effort field`, async () => {
      const { body } = await outgoingBody('openai-compatible', {
        messages: USER,
        reasoning: { effort },
      })
      expect(body['reasoning_effort']).toBe(effort)
    })
  }

  it('E43 negative: no reasoning (or no effort) adds no vendor field', async () => {
    for (const request of [
      { messages: USER } satisfies ChatRequest,
      { messages: USER, reasoning: {} } satisfies ChatRequest,
    ]) {
      const { body } = await outgoingBody('openai-compatible', request)
      expect('reasoning_effort' in body).toBe(false)
      expect('thinking' in body).toBe(false)
      expect('thinkingConfig' in body).toBe(false)
    }
  })
})

describe('E44: reasoning effort → anthropic thinking (R20)', () => {
  it('medium enables thinking with budget_tokens 8192', async () => {
    const { body } = await outgoingBody('anthropic', {
      messages: USER,
      maxOutputTokens: 64_000,
      reasoning: { effort: 'medium' },
    })
    expect(body['thinking']).toEqual({ type: 'enabled', budget_tokens: 8192 })
    // Installed SDK (3.0.81) adds the budget on top: thinking tokens ride
    // above the visible maxOutputTokens (documented in S-06 R20).
    expect(body['max_tokens']).toBe(64_000 + 8192)
  })

  it('high enables thinking with budget_tokens 32000', async () => {
    const { body } = await outgoingBody('anthropic', {
      messages: USER,
      maxOutputTokens: 64_000,
      reasoning: { effort: 'high' },
    })
    expect(body['thinking']).toEqual({ type: 'enabled', budget_tokens: 32000 })
    expect(body['max_tokens']).toBe(64_000 + 32_000)
  })

  it.each(['low', 'minimal'] as const)('effort "%s" sends no thinking field (disabled)', async (effort) => {
    const { body } = await outgoingBody('anthropic', { messages: USER, reasoning: { effort } })
    expect('thinking' in body).toBe(false)
  })

  it('E44 negative: no reasoning sends no thinking field', async () => {
    const { body } = await outgoingBody('anthropic', { messages: USER })
    expect('thinking' in body).toBe(false)
  })
})

describe('E45: anthropic budget never exceeds max_tokens - 1 (R20)', () => {
  it('clamps the high budget to maxOutputTokens - 1', async () => {
    const { body } = await outgoingBody('anthropic', {
      messages: USER,
      maxOutputTokens: 8_192,
      reasoning: { effort: 'high' },
    })
    expect(body['thinking']).toEqual({ type: 'enabled', budget_tokens: 8191 })
  })

  it('uses the R10 default 4096 when maxOutputTokens is absent (budget 4095)', async () => {
    const { body } = await outgoingBody('anthropic', { messages: USER, reasoning: { effort: 'medium' } })
    expect(body['thinking']).toEqual({ type: 'enabled', budget_tokens: 4095 })
    // SDK wire: its own model default max_tokens (4096 for an unknown id)
    // plus the clamped budget — the budget never exceeds maxOutputTokens − 1.
    expect(body['max_tokens']).toBe(4096 + 4095)
  })
})

describe('E46: reasoning effort → gemini thinkingConfig.thinkingBudget (R20)', () => {
  const BUDGETS: Readonly<Record<ReasoningEffort, number>> = {
    minimal: 0,
    low: 1024,
    medium: 8192,
    high: 24_576,
  }
  for (const effort of Object.keys(BUDGETS) as readonly ReasoningEffort[]) {
    it(`projects effort "${effort}" to thinkingBudget ${String(BUDGETS[effort])}`, async () => {
      const { body } = await outgoingBody('gemini', { messages: USER, reasoning: { effort } })
      const config = body['generationConfig'] as Outgoing | undefined
      expect(config?.['thinkingConfig']).toEqual({ thinkingBudget: BUDGETS[effort] })
    })
  }

  it('E46 negative: no reasoning sends no thinkingConfig', async () => {
    const { body } = await outgoingBody('gemini', { messages: USER })
    const config = body['generationConfig'] as Outgoing | undefined
    expect(config?.['thinkingConfig']).toBeUndefined()
  })
})

describe('E47: compat rules over the port (R21)', () => {
  const BASE = {
    messages: USER,
    temperature: 0.2,
    topP: 0.9,
    reasoning: { effort: 'medium' } as const,
  } satisfies ChatRequest

  it('drop_reasoning_effort removes reasoning_effort from the body', async () => {
    const { body } = await outgoingBody('openai-compatible', { ...BASE, compat: ['drop_reasoning_effort'] })
    expect('reasoning_effort' in body).toBe(false)
    expect(body['temperature']).toBe(0.2)
    expect(body['top_p']).toBe(0.9)
  })

  it('temperature_one sets temperature 1 and deletes top_p', async () => {
    const { body } = await outgoingBody('openai-compatible', { ...BASE, compat: ['temperature_one'] })
    expect(body['temperature']).toBe(1)
    expect('top_p' in body).toBe(false)
    expect(body['reasoning_effort']).toBe('medium')
  })

  it('both rules together both apply', async () => {
    const { body } = await outgoingBody('openai-compatible', {
      ...BASE,
      compat: ['drop_reasoning_effort', 'temperature_one'],
    })
    expect('reasoning_effort' in body).toBe(false)
    expect(body['temperature']).toBe(1)
    expect('top_p' in body).toBe(false)
  })

  it('compat rules are not applied on the anthropic transport (R21)', async () => {
    const { body } = await outgoingBody('anthropic', {
      messages: USER,
      temperature: 0.2,
      topP: 0.9,
      compat: ['drop_reasoning_effort', 'temperature_one'],
    })
    // R21 never touches the anthropic body: with no reasoning effort the SDK
    // keeps the sampling params, and neither rule rewrites them.
    expect('thinking' in body).toBe(false)
    expect(body['temperature']).toBe(0.2)
    expect(body['top_p']).toBe(0.9)
  })
})

describe('E48: explicit reasoning_content_empty_on_tool_calls over the port (R21/R15)', () => {
  it('fills the empty field on a tool-call assistant message', async () => {
    const request: ChatRequest = {
      messages: [
        ...USER,
        { role: 'assistant', content: [{ type: 'tool_call', callId: 'call_a', name: 'get_weather', arguments: { loc: 'SF' } }] },
        {
          role: 'tool',
          content: [{ type: 'tool_result', callId: 'call_a', content: [{ type: 'text', text: '20C' }], isError: false }],
        },
        {
          role: 'assistant',
          content: [
            { type: 'reasoning', text: 'why' },
            { type: 'tool_call', callId: 'call_b', name: 'get_weather', arguments: { loc: 'NYC' } },
          ],
        },
        { role: 'tool', content: [{ type: 'tool_result', callId: 'call_b', content: [{ type: 'text', text: '21C' }], isError: false }] },
      ],
      compat: ['reasoning_content_empty_on_tool_calls'],
    }
    const { body } = await outgoingBody('openai-compatible', request)
    const messages = body['messages'] as Outgoing[]
    expect(messages[1]).toEqual({
      role: 'assistant',
      content: null,
      reasoning_content: '',
      tool_calls: [
        { id: 'call_a', type: 'function', function: { name: 'get_weather', arguments: '{"loc":"SF"}' } },
      ],
    })
  })
})
