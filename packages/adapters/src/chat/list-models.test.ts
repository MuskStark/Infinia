// Model listing per wire format (S-06; 2026-12-03 补): the upstream call
// behind `POST /providers/:id/models/sync` and the model-less connection
// test. One GET per vendor shape, the vendor's own auth header, ids and
// display names normalised; failures classify like chat failures do.
import { describe, expect, it } from 'vitest'

import { scriptedFetch } from './fixtures.js'
import { listProviderModels } from './list-models.js'
import type { ListModelsConnection } from './list-models.js'

const KEY = 'sk-list-secret'

describe('listProviderModels', () => {
  it('openai-compatible: GET {baseUrl}/models with a bearer key; ids from `data`', async () => {
    const { fetcher, calls } = scriptedFetch([
      { status: 200, body: JSON.stringify({ object: 'list', data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }) },
    ])
    const connection: ListModelsConnection = { providerType: 'openai-compatible', apiKey: KEY, baseUrl: 'https://api.deepseek.com/' }
    const listed = await listProviderModels(connection, fetcher, new AbortController().signal)
    expect(listed).toEqual([{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }])
    expect(calls[0]?.url).toBe('https://api.deepseek.com/models')
    expect(calls[0]?.headers['authorization']).toBe(`Bearer ${KEY}`)
    expect(calls[0]?.body).toBeUndefined() // a GET carries no body
  })

  it('openai-compatible: default base URL when none is configured', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: JSON.stringify({ data: [{ id: 'gpt-4o' }] }) }])
    await listProviderModels({ providerType: 'openai-compatible', apiKey: KEY }, fetcher, new AbortController().signal)
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models')
  })

  it('anthropic: GET {baseUrl}/v1/models with x-api-key and version; display_name as label', async () => {
    const { fetcher, calls } = scriptedFetch([
      { status: 200, body: JSON.stringify({ data: [{ id: 'claude-sonnet-4-5', display_name: 'Claude Sonnet 4.5' }] }) },
    ])
    const listed = await listProviderModels({ providerType: 'anthropic', apiKey: KEY }, fetcher, new AbortController().signal)
    expect(listed).toEqual([{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }])
    expect(calls[0]?.url).toBe('https://api.anthropic.com/v1/models')
    expect(calls[0]?.headers['x-api-key']).toBe(KEY)
    expect(calls[0]?.headers['anthropic-version']).toBe('2023-06-01')
  })

  it('gemini: GET {baseUrl}/v1beta/models with x-goog-api-key; `models/` prefix stripped', async () => {
    const { fetcher, calls } = scriptedFetch([
      { status: 200, body: JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash' }] }) },
    ])
    const listed = await listProviderModels({ providerType: 'gemini', apiKey: KEY }, fetcher, new AbortController().signal)
    expect(listed).toEqual([{ id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' }])
    expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models')
    expect(calls[0]?.headers['x-goog-api-key']).toBe(KEY)
    // The key travels in a header, never in the URL.
    expect(calls[0]?.url).not.toContain(KEY)
  })

  it('a rejected key classifies as UPSTREAM_AUTH_FAILED with the key redacted', async () => {
    const { fetcher } = scriptedFetch([
      { status: 401, body: JSON.stringify({ error: { message: `Authentication Fails: ${KEY}` } }) },
    ])
    await expect(
      listProviderModels({ providerType: 'openai-compatible', apiKey: KEY }, fetcher, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'UPSTREAM_AUTH_FAILED', message: 'Authentication Fails: ***' })
  })

  it('a network failure is a retryable UPSTREAM_PROVIDER_FAILED', async () => {
    const fetcher = async (): Promise<Response> => {
      throw new Error('socket hang up')
    }
    await expect(
      listProviderModels({ providerType: 'anthropic', apiKey: KEY }, fetcher, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED', retryable: true })
  })

  it('a body without a model array is a provider failure, not an empty list', async () => {
    const { fetcher } = scriptedFetch([{ status: 200, body: JSON.stringify({ object: 'list' }) }])
    await expect(
      listProviderModels({ providerType: 'openai-compatible', apiKey: KEY }, fetcher, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'UPSTREAM_PROVIDER_FAILED' })
  })

  it('entries without an id are skipped', async () => {
    const { fetcher } = scriptedFetch([{ status: 200, body: JSON.stringify({ data: [{ name: 'x' }, { id: 'real' }] }) }])
    const listed = await listProviderModels({ providerType: 'openai-compatible', apiKey: KEY }, fetcher, new AbortController().signal)
    expect(listed).toEqual([{ id: 'real' }])
  })

  it('an unknown provider type is INVALID_PROVIDER_TYPE, before any request', async () => {
    const { fetcher, calls } = scriptedFetch([{ status: 200, body: '{}' }])
    await expect(
      listProviderModels({ providerType: 'nope' as ListModelsConnection['providerType'], apiKey: KEY }, fetcher, new AbortController().signal),
    ).rejects.toThrow('INVALID_PROVIDER_TYPE')
    expect(calls).toEqual([])
  })
})
