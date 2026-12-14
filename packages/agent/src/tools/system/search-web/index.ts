import { z } from 'zod'

import type { HttpResponse } from '@infinia/v2-protocol'

import type { Tool, ToolResult } from '../../types.js'

/**
 * The `search-web` tool (builtin.md, card R1.10): queries a configurable web
 * search endpoint through the injected HTTP port. When no endpoint has been
 * wired in by the composition root (settings or environment not provided), it
 * reports `UNPROCESSABLE_SEARCH_UNCONFIGURED` (the code R1.10 specifies).
 */

export const SEARCH_TIMEOUT_MS = 30_000
export const SEARCH_DEFAULT_MAX_RESULTS = 10

export interface SearchEndpointConfig {
  /** Absolute http(s) URL of the search endpoint. */
  endpoint: string
  /** Extra request headers (e.g. an authorization header derived from settings). */
  headers?: Record<string, string> | undefined
}

export interface SearchWebToolOptions {
  /** The configured endpoint; absent means the tool stays unusable. */
  search?: SearchEndpointConfig | undefined
}

export const SearchWebInputSchema = z.strictObject({
  query: z.string().min(1).max(400),
  maxResults: z.number().int().min(1).max(20).optional(),
})
export type SearchWebInput = z.infer<typeof SearchWebInputSchema>

interface SearchHit {
  url: string
  title?: string
  snippet?: string
}

interface NormalizedResults {
  hits: SearchHit[]
  flaggedByEndpoint: boolean
}

/**
 * Wire convention (self-defined pending a settings spec; see card report):
 * the endpoint receives `POST {query, maxResults}` as JSON and answers with
 * JSON `{results: [{url, title?, snippet?}], truncated?}`. Entries without a
 * non-empty `url` string are dropped; `truncated: true` is passed through.
 * A body that is not an object with a `results` array is unparseable
 * (`SEARCH_FAILED`). Returns `undefined` for such bodies.
 */
function normalizeResults(parsed: unknown): NormalizedResults | undefined {
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const record = parsed as { results?: unknown; truncated?: unknown }
  if (!Array.isArray(record.results)) return undefined
  const hits: SearchHit[] = []
  for (const entry of record.results) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const shaped = entry as { url?: unknown; title?: unknown; snippet?: unknown }
    if (typeof shaped.url !== 'string' || shaped.url === '') continue
    const hit: SearchHit = { url: shaped.url }
    if (typeof shaped.title === 'string' && shaped.title !== '') hit.title = shaped.title
    if (typeof shaped.snippet === 'string' && shaped.snippet !== '') hit.snippet = shaped.snippet
    hits.push(hit)
  }
  return { hits, flaggedByEndpoint: record.truncated === true }
}

export function createSearchWebTool(options: SearchWebToolOptions = {}): Tool<SearchWebInput> {
  return {
    name: 'search-web',
    description: 'Search the web with the configured search endpoint and return titled result links.',
    inputSchema: SearchWebInputSchema,
    capability: { effect: 'network', scope: 'outside' },
    async execute(input, ctx) {
      const config = options.search
      if (config === undefined) {
        return {
          ok: false,
          error: {
            code: 'UNPROCESSABLE_SEARCH_UNCONFIGURED',
            message:
              'no web search endpoint is configured; configure one in the settings to enable web search',
          },
        }
      }
      const maxResults = input.maxResults ?? SEARCH_DEFAULT_MAX_RESULTS
      const deadline = AbortSignal.timeout(SEARCH_TIMEOUT_MS)
      const signal = AbortSignal.any([ctx.signal, deadline])
      // Bound local alias: the port's method is invoked through an alias so
      // the core carries no direct global-network call (boundary gate).
      const send = ctx.ports.http.fetch.bind(ctx.ports.http)
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...config.headers,
      }
      let response: HttpResponse
      try {
        response = await send(
          config.endpoint,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ query: input.query, maxResults }),
          },
          signal,
        )
      } catch (error: unknown) {
        return searchFailure(input.query, error, ctx.signal)
      }
      if (response.status < 200 || response.status > 299) {
        return {
          ok: false,
          error: {
            code: 'SEARCH_FAILED',
            message: `the search endpoint responded with HTTP status ${String(response.status)}`,
          },
        }
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(response.body) as unknown
      } catch {
        return {
          ok: false,
          error: {
            code: 'SEARCH_FAILED',
            message: 'the search endpoint returned a body that is not valid JSON',
          },
        }
      }
      const normalized = normalizeResults(parsed)
      if (normalized === undefined) {
        return {
          ok: false,
          error: {
            code: 'SEARCH_FAILED',
            message: 'the search endpoint returned a body without a results array',
          },
        }
      }
      // builtin.md: fewer hits than requested is not truncation; a larger hit
      // list (or the endpoint's own truncated flag) is.
      const truncated = normalized.flaggedByEndpoint || normalized.hits.length > maxResults
      return {
        ok: true,
        output: {
          query: input.query,
          results: normalized.hits.slice(0, maxResults),
          truncated,
        },
      }
    },
    target: (input) => input.query,
    summarize: (output) => {
      const shaped = output as { query?: unknown; results?: unknown }
      const query = typeof shaped.query === 'string' ? shaped.query.slice(0, 96) : ''
      const list = Array.isArray(shaped.results) ? shaped.results : []
      return `searched web "${query}" (${String(list.length)} results)`
    },
  }
}

/**
 * Maps a port rejection onto the tool's error codes (same abort sourcing as
 * the `fetch` tool: deadline vs. turn cancellation, then network failure).
 */
function searchFailure(query: string, error: unknown, turnSignal: AbortSignal): ToolResult {
  if ((error as { code?: unknown }).code === 'ABORTED') {
    if (turnSignal.aborted) {
      return {
        ok: false,
        error: { code: 'CANCELLED', message: `the web search for "${query}" was cancelled` },
      }
    }
    return {
      ok: false,
      error: {
        code: 'SEARCH_TIMEOUT',
        message: `the web search for "${query}" timed out after ${String(SEARCH_TIMEOUT_MS)} ms`,
      },
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: { code: 'SEARCH_FAILED', message: `the web search for "${query}" failed: ${message}` },
  }
}
