import { describe, expect, it } from 'vitest'

import { createProvider, fakeFactory, providerWorld, seedDefaultModel } from './testing.js'

/**
 * R11 model resolution (S-15 R11; card: 会话 model → 设置 chat.defaultModelId,
 * 两者皆空 / 提供商未配置 / 密钥缺失 → UNPROCESSABLE_NO_MODEL 并说明原因).
 */

describe('ProviderService.resolveChat (R11)', () => {
  it('a session model wins over the settings default', async () => {
    const { service, factory } = providerWorld(fakeFactory({ catalog: [] }))
    await createProvider(service)
    const resolved = await service.resolveChat('claude-sonnet-4-5')
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.modelId).toBe('claude-sonnet-4-5')
    expect(resolved.providerId).toBe('p_1')
    // Unknown to the (empty) catalog: the §3.8 conservative defaults apply.
    expect(resolved.contextWindow).toBe(32768)
    expect(resolved.maxOutput).toBe(4096)
    // The port receives the session model and the stored key.
    expect(factory.configs[0]?.model).toBe('claude-sonnet-4-5')
    expect(factory.configs[0]?.apiKey).toBe('sk-super-secret-1234')
  })

  it('without a session model the settings default is used', async () => {
    const { service, store, factory } = providerWorld(fakeFactory({ catalog: [] }))
    await createProvider(service)
    await seedDefaultModel(store, 'gpt-4o')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.modelId).toBe('gpt-4o')
    expect(factory.configs[0]?.model).toBe('gpt-4o')
  })

  it('both levels unset is UNPROCESSABLE_NO_MODEL with a reason', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    const resolved = await service.resolveChat(null)
    expect('error' in resolved && resolved.error).toBe('UNPROCESSABLE_NO_MODEL')
    if ('error' in resolved) {
      expect(resolved.message).toContain('chat.defaultModelId')
      expect(resolved.message).not.toContain('sk-super-secret-1234')
    }
  })

  it('no configured provider (or no stored key) is UNPROCESSABLE_NO_MODEL', async () => {
    const { service } = providerWorld()
    await createProvider(service, { apiKey: undefined })
    const withKeyless = await service.resolveChat('gpt-4o')
    expect('error' in withKeyless && withKeyless.error).toBe('UNPROCESSABLE_NO_MODEL')
    if ('error' in withKeyless) expect(withKeyless.message).toContain('no provider has a stored API key')

    await service.remove('p_1')
    const withNone = await service.resolveChat('gpt-4o')
    if ('error' in withNone) expect(withNone.message).toContain('no provider has a stored API key')
    expect('error' in withNone).toBe(true)
  })

  it('prefers the provider whose synced list contains the model id', async () => {
    const { service, store } = providerWorld(
      fakeFactory({
        catalog: [
          { id: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 },
          { id: 'claude-sonnet-4-5', contextWindow: 200000, maxOutput: 64000 },
        ],
      }),
    )
    await createProvider(service, { name: 'OpenAI' })
    await createProvider(service, { name: 'Anthropic', providerType: 'anthropic' })
    await service.syncModels('p_1')
    await service.syncModels('p_2')
    await seedDefaultModel(store, 'claude-sonnet-4-5')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.providerId).toBe('p_2')
    expect(resolved.contextWindow).toBe(200000)
  })

  it('a model absent from every synced list falls back to the first configured provider', async () => {
    const { service, store } = providerWorld(fakeFactory({ catalog: [{ id: 'gpt-4o', contextWindow: 128000, maxOutput: 16384 }] }))
    await createProvider(service)
    await service.syncModels('p_1')
    await seedDefaultModel(store, 'custom-model')
    const resolved = await service.resolveChat(null)
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    expect(resolved.providerId).toBe('p_1')
    expect(resolved.modelId).toBe('custom-model')
  })

  it('the resolved port is usable (the stream can be consumed to finish)', async () => {
    const { service } = providerWorld()
    await createProvider(service)
    const resolved = await service.resolveChat('gpt-4o')
    if ('error' in resolved) throw new Error(`expected a resolution: ${resolved.message}`)
    const events: string[] = []
    for await (const event of resolved.port.stream(
      { messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] },
      new AbortController().signal,
    )) {
      events.push(event.type)
    }
    expect(events).toEqual(['text.delta', 'finish'])
  })
})
