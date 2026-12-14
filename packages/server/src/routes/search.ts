import { extensionGroup } from '@infinia/v2-protocol'
import type { SettingsDocument } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'

/**
 * Web-search adapter route 〔specs/settings R34, 2026-12-13 · 代码审查〕: the
 * agent's `search-web` tool (specs/tools/builtin.md) POSTs
 * `{query, maxResults}` to one configured endpoint and reads back
 * `{results:[{url,title,snippet}], truncated}`. The chosen provider is a
 * **SearXNG** instance (open source, no API key; specs/settings R34) whose
 * JSON API answers GET — this route is the adapter between the two shapes.
 * The search provider configuration lives in the settings document's
 * `client` group (`client.webSearch = {baseUrl, enabled}`); the route reads
 * it live, so the composer's globe toggle applies without a restart (the
 * boot-time endpoint injection in the composition root only decides whether
 * the endpoint exists at all).
 */

/** The `client.webSearch` settings shape (specs/settings R34). */
export interface WebSearchSettings {
  /** The SearXNG instance base URL, e.g. `http://searx.lan:8080`. */
  baseUrl: string
  /** Off = the adapter answers UNPROCESSABLE_SEARCH_UNCONFIGURED. */
  enabled: boolean
}

/** What the route needs: the settings document and an injectable fetch. */
export interface SearchRouteDeps {
  get(): Promise<SettingsDocument>
  /** Outbound HTTP; `globalThis.fetch` by default (tests inject a fake). */
  fetchImpl?: typeof fetch | undefined
}

/** SearXNG request budget (same value the agent tool enforces upstream). */
export const SEARCH_TIMEOUT_MS = 30_000
/** Mirrors the tool's maxResults clamp (specs/tools/builtin.md search-web). */
export const SEARCH_MAX_RESULTS = 20

interface SearxResult {
  url?: unknown
  title?: unknown
  content?: unknown
}

interface SearxPayload {
  results?: unknown
}

interface SearchRequestBody {
  query?: unknown
  maxResults?: unknown
}

/** Reads and validates `client.webSearch`; `null` = unconfigured/disabled. */
export function parseWebSearchSettings(client: unknown): WebSearchSettings | null {
  if (typeof client !== 'object' || client === null || Array.isArray(client)) return null
  const raw = (client as Record<string, unknown>).webSearch
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const baseUrl = typeof record.baseUrl === 'string' ? record.baseUrl.trim() : ''
  if (baseUrl === '' || !/^https?:\/\//.test(baseUrl)) return null
  return { baseUrl: baseUrl.replace(/\/+$/, ''), enabled: record.enabled !== false }
}

/**
 * Whether a hostname points at the local network (specs/settings R37's
 * `ext.desktop.allowPrivateNetwork` enforcement point): loopback names,
 * the home-network pseudo-TLDs, bare single-label hostnames and the
 * RFC1918/link-local IPv4 ranges. Public hosts pass.
 */
export function isPrivateHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true
  if (name.endsWith('.lan') || name.endsWith('.internal')) return true
  if (!name.includes('.')) return true
  if (name === '::1' || name === '[::1]') return true
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name)
  if (ipv4 !== null) {
    const octets = ipv4.slice(1).map((part) => Number(part))
    const [a, b] = octets as [number, number, number, number]
    if (octets.some((octet) => octet > 255)) return false
    if (a === 127 || a === 10 || a === 0) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 169 && b === 254) return true
  }
  return false
}

/**
 * Reads the `ext.desktop.allowPrivateNetwork` switch off the document
 * (specs/settings R37); a missing or malformed group reads as the default
 * (allowed).
 */
export function parseAllowPrivateNetwork(document: SettingsDocument): boolean {
  const group = extensionGroup(document, 'ext.desktop')
  return group === undefined ? true : group.allowPrivateNetwork !== false
}

/** One SearXNG hit → the tool's `{url,title,snippet}` element. */
function toHit(entry: SearxResult): { url: string; title: string; snippet: string } | null {
  if (typeof entry.url !== 'string' || entry.url === '') return null
  return {
    url: entry.url,
    title: typeof entry.title === 'string' ? entry.title : entry.url,
    snippet: typeof entry.content === 'string' ? entry.content : '',
  }
}

export function registerSearchRoute(app: FastifyInstance, deps: SearchRouteDeps): void {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init))

  app.post('/api/v1/tools/search', async (request) => {
    const body = (request.body ?? {}) as SearchRequestBody
    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (query === '' || query.length > 400) {
      throw new ApiError({
        code: 'INVALID_BODY',
        message: 'query must be a string of 1-400 characters',
        details: { path: 'query' },
      })
    }
    const maxResults =
      typeof body.maxResults === 'number' && Number.isInteger(body.maxResults) && body.maxResults >= 1
        ? Math.min(body.maxResults, SEARCH_MAX_RESULTS)
        : 10

    const document = await deps.get()
    const webSearch = parseWebSearchSettings(document.client)
    if (webSearch === null || !webSearch.enabled) {
      throw new ApiError({
        code: 'UNPROCESSABLE_SEARCH_UNCONFIGURED',
        message: 'no web search provider is configured; set one in the settings (SearXNG base URL)',
      })
    }
    // specs/settings R37 (card 灰色设置): the local-network switch is read
    // live — off means loopback/LAN provider URLs answer as unconfigured.
    if (!parseAllowPrivateNetwork(document) && isPrivateHost(new URL(webSearch.baseUrl).hostname)) {
      throw new ApiError({
        code: 'UNPROCESSABLE_SEARCH_UNCONFIGURED',
        message: 'the configured provider URL points at the local network, which is disabled (允许访问本地网络地址 off)',
      })
    }

    const url = `${webSearch.baseUrl}/search?q=${encodeURIComponent(query)}&format=json`
    let payload: SearxPayload
    try {
      const response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) })
      if (response.status < 200 || response.status > 299) {
        throw new ApiError({
          code: 'UPSTREAM_SEARCH_FAILED',
          message: `the search provider responded with HTTP status ${String(response.status)}`,
        })
      }
      payload = (await response.json()) as SearxPayload
    } catch (error) {
      if (error instanceof ApiError) throw error
      throw new ApiError({
        code: 'UPSTREAM_SEARCH_FAILED',
        message: 'the search provider could not be reached or returned invalid JSON',
      })
    }
    if (typeof payload !== 'object' || payload === null || !Array.isArray(payload.results)) {
      throw new ApiError({
        code: 'UPSTREAM_SEARCH_FAILED',
        message: 'the search provider returned a body without a results array',
      })
    }
    const results = (payload.results as SearxResult[])
      .map(toHit)
      .filter((hit): hit is { url: string; title: string; snippet: string } => hit !== null)
      .slice(0, maxResults)
    return { query, results, truncated: false }
  })
}
