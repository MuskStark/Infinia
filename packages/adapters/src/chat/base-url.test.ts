import { describe, expect, it } from 'vitest'

import type { ChatRequest } from '@infinia/v2-protocol'

import { scriptedFetch } from './fixtures.js'
import { createChatPort } from './index.js'

// The stored `baseUrl` is the vendor root (S-06), but users and vendor
// presets (Cherry Studio's provider registry) may paste a URL that already
// carries the version segment. Either spelling must reach the same endpoint.
const REQUEST: ChatRequest = {
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

async function requestUrlFor(
  config: { providerType: 'anthropic' | 'gemini'; baseUrl: string },
): Promise<string | undefined> {
  const { fetcher, calls } = scriptedFetch([{ status: 400, body: '{}' }])
  const port = createChatPort({ ...config, apiKey: 'k', model: 'm' }, { fetch: fetcher })
  await port
    .stream(REQUEST, new AbortController().signal)
    [Symbol.asyncIterator]()
    .next()
    .catch(() => undefined) // the error response throws; only the request is of interest
  return calls[0]?.url
}

describe('version segment of the vendor base URL', () => {
  it('anthropic appends /v1 to a vendor root', async () => {
    expect(await requestUrlFor({ providerType: 'anthropic', baseUrl: 'https://api.anthropic.com' })).toBe(
      'https://api.anthropic.com/v1/messages',
    )
  })

  it('anthropic keeps a base URL that already ends with /v1', async () => {
    expect(await requestUrlFor({ providerType: 'anthropic', baseUrl: 'https://proxy.example.com/v1/' })).toBe(
      'https://proxy.example.com/v1/messages',
    )
  })

  it('gemini appends /v1beta to a vendor root and keeps it when present', async () => {
    expect(await requestUrlFor({ providerType: 'gemini', baseUrl: 'https://gw.example.com' })).toContain(
      'https://gw.example.com/v1beta/models/m:streamGenerateContent',
    )
    expect(await requestUrlFor({ providerType: 'gemini', baseUrl: 'https://gw.example.com/v1beta' })).toContain(
      'https://gw.example.com/v1beta/models/m:streamGenerateContent',
    )
  })
})
