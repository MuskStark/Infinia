// Web-search endpoint wiring (specs/settings R34): the holder parses the
// persisted settings document and exposes the adapter endpoint only while a
// provider is configured; unreadable documents keep the tool honestly
// unconfigured.
import { describe, expect, it } from 'vitest'
import type { StorePort } from '@infinia/v2-protocol'
import type { JsonValue } from '@infinia/v2-protocol'

import { createLiveSearchEndpoint, parseWebSearchSettings } from './compose/search.js'

function storeReturning(value: JsonValue | null, fail = false): StorePort {
  return {
    get: async () => {
      if (fail) throw new Error('store unavailable')
      return value
    },
    set: async () => {},
    delete: async () => true,
    keys: async () => [],
    list: async () => ({ items: [], nextCursor: null }),
  } as unknown as StorePort
}

const CONFIGURED_DOC = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: { webSearch: { baseUrl: 'http://searx.lan:8080', enabled: true } },
} as unknown as JsonValue

describe('parseWebSearchSettings', () => {
  it('accepts an http(s) base URL and defaults enabled to true', () => {
    expect(parseWebSearchSettings({ webSearch: { baseUrl: ' http://searx.lan:8080/ ' } })).toEqual({
      baseUrl: 'http://searx.lan:8080',
      enabled: true,
    })
    expect(parseWebSearchSettings({ webSearch: { baseUrl: 'https://s.example', enabled: false } })).toEqual({
      baseUrl: 'https://s.example',
      enabled: false,
    })
  })

  it('rejects non-http values, non-objects and missing URLs', () => {
    expect(parseWebSearchSettings(undefined)).toBeNull()
    expect(parseWebSearchSettings({ webSearch: 'nope' })).toBeNull()
    expect(parseWebSearchSettings({ webSearch: { baseUrl: 'ftp://x' } })).toBeNull()
    expect(parseWebSearchSettings({ webSearch: { baseUrl: '' } })).toBeNull()
  })
})

describe('createLiveSearchEndpoint', () => {
  it('exposes the adapter endpoint once a configured document is read', async () => {
    const holder = createLiveSearchEndpoint(storeReturning(CONFIGURED_DOC), 'http://127.0.0.1:24058')
    expect(holder.current()).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(holder.current()).toEqual({ endpoint: 'http://127.0.0.1:24058/api/v1/tools/search' })
  })

  it('stays unconfigured without a provider and on store failures', async () => {
    const none = createLiveSearchEndpoint(storeReturning({ client: {} } as unknown as JsonValue), 'http://x')
    const broken = createLiveSearchEndpoint(storeReturning(null, true), 'http://x')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(none.current()).toBeUndefined()
    expect(broken.current()).toBeUndefined()
  })
})
