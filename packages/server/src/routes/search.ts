import net from 'node:net'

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
 * the home-network pseudo-TLDs, bare single-label hostnames, and every
 * non-public IP literal. 〔2026-12-29 补 · 安全审查〕(specs/http tools/search
 * row): the address table now covers **every** non-public range — the same
 * table the agent egress guard enforces (`packages/adapters/src/store/
 * guarded-http.ts`, specs/store S-12 R2): "this network" 0/8, CGNAT
 * 100.64/10, benchmarking 198.18/15, IETF protocol assignments 192.0.0/24,
 * multicast 224/4, reserved 240/4, plus the IPv6 unspecified/loopback/ULA/
 * link-local/deprecated site-local space, with IPv4-mapped and NAT64 forms
 * judged by their inner IPv4. The route keeps no `@infinia/v2-adapters`
 * dependency, so the table lives here and is kept in step by these tests.
 * Public hosts pass; a quad-shaped name with an out-of-range octet fails
 * closed.
 */
export function isPrivateHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '').replace(/^\[/, '').replace(/\]$/, '')
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true
  if (name.endsWith('.lan') || name.endsWith('.internal')) return true
  // A colon-shaped name is an IPv6 literal or nothing a public host uses:
  // judge the literal, fail closed on an unparsable one (before the bare-
  // hostname rule below — a global like `2606:4700::1111` has no dot).
  if (name.includes(':')) return net.isIP(name) === 6 ? isRefusedIpv6(name) : true
  if (!name.includes('.')) return true
  const quad = ipv4OctetsOf(name)
  if (quad !== null) return quad.ok ? isRefusedIpv4(quad.octets) : true
  return false
}

/** The four octets of an IPv4-shaped hostname; `ok:false` = malformed (fail closed). */
function ipv4OctetsOf(name: string): { ok: boolean; octets: number[] } | null {
  const pieces = name.split('.')
  if (pieces.length !== 4) return null
  const octets: number[] = []
  for (const piece of pieces) {
    if (!/^\d{1,3}$/.test(piece)) return { ok: false, octets }
    const value = Number(piece)
    if (value > 255) return { ok: false, octets }
    octets.push(value)
  }
  return { ok: true, octets }
}

/**
 * The non-public IPv4 ranges (specs/store S-12 R2): loopback, RFC 1918, "this
 * network", multicast and reserved, link-local, CGNAT / RFC 6598 shared
 * address space, RFC 2544 benchmarking, and the IETF protocol assignments.
 */
function isRefusedIpv4(octets: number[]): boolean {
  const [first = -1, second = -1, third = -1] = octets
  return (
    first === 127 || // loopback
    first === 10 || // RFC 1918
    first === 0 || // "this network", including the unspecified 0.0.0.0
    first >= 224 || // multicast 224/4 and reserved 240/4
    (first === 172 && second >= 16 && second <= 31) || // RFC 1918
    (first === 192 && second === 168) || // RFC 1918
    (first === 169 && second === 254) || // link-local
    (first === 100 && second >= 64 && second <= 127) || // RFC 6598 shared address space
    (first === 198 && second >= 18 && second <= 19) || // RFC 2544 benchmarking
    (first === 192 && second === 0 && third === 0) // RFC 6890 IETF protocol assignments
  )
}

/** Expands an IPv6 literal into its eight 16-bit groups, or null. */
function parseIpv6Groups(text: string): number[] | null {
  const halves = text.split('::')
  if (text.includes('%') || halves.length > 2) return null // zone id → fail closed
  const parseSide = (side: string): number[] | null => {
    if (side === '') return []
    const groups: number[] = []
    const segments = side.split(':')
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] ?? ''
      const octets = segment.includes('.') ? ipv4OctetsOf(segment) : null
      if (octets !== null && octets.ok && index === segments.length - 1) {
        groups.push(((octets.octets[0] ?? 0) << 8) | (octets.octets[1] ?? 0), ((octets.octets[2] ?? 0) << 8) | (octets.octets[3] ?? 0))
      } else if (octets === null && /^[0-9a-f]{1,4}$/.test(segment)) {
        groups.push(Number.parseInt(segment, 16))
      } else {
        return null
      }
    }
    return groups
  }
  const head = parseSide(halves[0] ?? '')
  const tail = parseSide(halves[1] ?? '')
  if (head === null || tail === null) return null
  const total = head.length + tail.length
  if (total > 8 || (halves.length === 1 && total !== 8)) return null
  return [...head, ...new Array<number>(8 - total).fill(0), ...tail]
}

/**
 * The non-public IPv6 space (specs/store S-12 R2): the unspecified address,
 * loopback, IPv4-mapped and NAT64 forms (judged by their inner IPv4), unique
 * local fc00::/7, link-local fe80::/10 and the deprecated site-local
 * fec0::/10. Unparsable input fails closed.
 */
function isRefusedIpv6(address: string): boolean {
  const groups = parseIpv6Groups(address)
  if (groups === null) return true
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups
  const tail = [g1, g2, g3, g4, g5, g6, g7]
  if (g0 === 0 && tail.every((group) => group === 0)) return true // ::
  if (g0 === 0 && g7 === 1 && tail.slice(0, 6).every((group) => group === 0)) return true // ::1
  const inner = (): number[] => [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]
  if (g0 === 0 && g5 === 0xffff && [g1, g2, g3, g4].every((group) => group === 0)) {
    return isRefusedIpv4(inner()) // ::ffff:a.b.c.d
  }
  if (g0 === 0x64 && g1 === 0xff9b && [g2, g3, g4, g5].every((group) => group === 0)) {
    return isRefusedIpv4(inner()) // 64:ff9b::/96, the NAT64 well-known prefix
  }
  return (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0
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
      // 〔2026-12-29 补 · 安全审查〕(specs/http tools/search row): redirects
      // are never followed — a provider could point the host's own fetch at
      // its LAN (the private-network guard above vets the configured base
      // URL only). With `redirect: 'manual'` the 3xx answer falls through the
      // status check below to UPSTREAM_SEARCH_FAILED.
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      })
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
