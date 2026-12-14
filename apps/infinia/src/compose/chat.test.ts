import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'
import type { ChatEvent, ChatPort, ChatRequest, Provider } from '@infinia/v2-protocol'
import { ProviderService } from '@infinia/v2-agent'
import type { ProviderChatFactory } from '@infinia/v2-agent'

import { createForwardingChatPort } from './chat.js'

/**
 * Host wiring of the per-model override defaults (S-06 R22〔2026-12-04 补〕,
 * S-15 R43): the forwarding chat port stamps the resolved provider's effective
 * `compat` and default `reasoningEffort` onto each request — an explicit
 * request field (the caller/session setting) always wins over the model layer.
 */

/** One world: a provider service over a fake store plus a request recorder. */
async function makeWorld(
  createBody: Record<string, unknown>,
): Promise<{ providers: ProviderService; recorded: ChatRequest[] }> {
  const recorded: ChatRequest[] = []
  const factory: ProviderChatFactory = {
    create: (): ChatPort => ({
      async *stream(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
        void signal
        recorded.push(request)
        yield { type: 'finish', reason: 'stop' }
      },
    }),
  }
  const providers = new ProviderService({
    store: new FakeStorePort(),
    clock: new FakeClock(Date.parse('2026-12-04T08:00:00.000Z')),
    chatFactory: factory,
  })
  const created: Provider = await providers.create({
    providerType: 'openai-compatible',
    name: 'Main',
    apiKey: 'sk-test',
    ...createBody,
  })
  void created
  return { providers, recorded }
}

/** Streams one request through the forwarding port with the given session model. */
async function forwardedRequest(
  world: Awaited<ReturnType<typeof makeWorld>>,
  sessionModel: string | null,
  request: ChatRequest,
): Promise<ChatRequest> {
  const port = createForwardingChatPort(world.providers, () => sessionModel)
  for await (const event of port.stream(request, new AbortController().signal)) void event
  const seen = world.recorded.at(-1)
  if (seen === undefined) throw new Error('the forwarding port did not reach the factory port')
  return seen
}

describe('createForwardingChatPort override defaults (R22〔2026-12-04 补〕)', () => {
  it('stamps the model override compat and default effort when the request omits them', async () => {
    const world = await makeWorld({
      models: { 'vendor/model-x': { compat: ['drop_reasoning_effort'], reasoningEffort: 'high' } },
    })
    const seen = await forwardedRequest(world, 'vendor/model-x', {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(seen.compat).toEqual(['drop_reasoning_effort'])
    expect(seen.reasoning).toEqual({ effort: 'high' })
  })

  it('an explicit request compat/reasoning wins over the model defaults', async () => {
    const world = await makeWorld({
      models: { 'vendor/model-x': { compat: ['temperature_one'], reasoningEffort: 'low' } },
    })
    const seen = await forwardedRequest(world, 'vendor/model-x', {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      compat: ['drop_reasoning_effort'],
      reasoning: { effort: 'medium' },
    })
    expect(seen.compat).toEqual(['drop_reasoning_effort'])
    expect(seen.reasoning).toEqual({ effort: 'medium' })
  })

  it('a provider without overrides forwards the request untouched', async () => {
    const world = await makeWorld({})
    const seen = await forwardedRequest(world, 'vendor/model-x', {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    })
    expect(seen.compat).toBeUndefined()
    expect(seen.reasoning).toBeUndefined()
  })
})
