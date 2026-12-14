import { SETTINGS_STORE_KEY } from '@infinia/v2-agent'
import type { SearchEndpointConfig } from '@infinia/v2-agent'
import type { StorePort } from '@infinia/v2-protocol'

/**
 * Web-search endpoint wiring (specs/settings R34, 2026-12-13 · 代码审查):
 * the agent's `search-web` tool (specs/tools/builtin.md) POSTs to one
 * configured endpoint — the composition root injects the server's own
 * adapter route `POST /api/v1/tools/search`, which reads the provider
 * (SearXNG instance base URL + enabled toggle) from the settings document's
 * `client.webSearch` per request. The provider choice needs no API key; the
 * endpoint becomes available on the boot after a baseUrl was first saved
 * (the holder below resolves asynchronously), while the toggle applies live.
 */

/** The `client.webSearch` settings shape (specs/settings R34). */
export interface WebSearchSettings {
  /** The SearXNG instance base URL, e.g. `http://searx.lan:8080`. */
  baseUrl: string
  /** Off = the adapter answers UNPROCESSABLE_SEARCH_UNCONFIGURED. */
  enabled: boolean
}

/** Reads and validates `client.webSearch` of a settings document; `null` =
 * unconfigured. Mirrors the server route's parser (one shape, two readers). */
export function parseWebSearchSettings(client: unknown): WebSearchSettings | null {
  if (typeof client !== 'object' || client === null || Array.isArray(client)) return null
  const raw = (client as Record<string, unknown>).webSearch
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : ''
  if (baseUrl === '' || !/^https?:\/\//.test(baseUrl)) return null
  return { baseUrl: baseUrl.replace(/\/+$/, ''), enabled: record.enabled !== false }
}

export interface LiveSearchEndpoint {
  /** The adapter endpoint once the settings document carries a provider;
   * `undefined` until then (the tool answers UNPROCESSABLE_SEARCH_UNCONFIGURED). */
  current(): SearchEndpointConfig | undefined
}

/**
 * Resolves the adapter endpoint from the persisted settings document. The
 * registry is built synchronously at boot, so the read starts here and the
 * holder flips when it lands — a tool call in that first moment answers
 * "unconfigured", which is the honest state.
 */
export function createLiveSearchEndpoint(store: StorePort, origin: string): LiveSearchEndpoint {
  let current: SearchEndpointConfig | undefined
  void (async () => {
    try {
      const raw = (await store.get(SETTINGS_STORE_KEY)) as { client?: unknown } | null
      if (raw !== null && parseWebSearchSettings(raw.client) !== null) {
        current = { endpoint: `${origin}/api/v1/tools/search` }
      }
    } catch {
      // Unreadable settings document: the tool stays honestly unconfigured.
    }
  })()
  return {
    current: () => current,
  }
}
