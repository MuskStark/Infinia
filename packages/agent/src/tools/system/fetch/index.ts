import { z } from 'zod'

import type { HttpResponse } from '@infinia/v2-protocol'

import type { Tool, ToolResult } from '../../types.js'
import { extractLinks, extractSummary, extractTitle } from './html.js'

/**
 * The `fetch` tool (builtin.md, card R1.10): retrieves an http(s) document
 * through the injected HTTP port and reduces it to a title, a markdown
 * extract and outbound links. All network I/O lives behind the port; the 30 s
 * deadline is enforced by handing the port a deadline signal it must honor
 * (an aborted request rejects with an `ABORTED`-coded error per the port
 * contract, which this tool maps to `FETCH_TIMEOUT`).
 */

export const FETCH_TIMEOUT_MS = 30_000
export const FETCH_DEFAULT_MAX_CHARS = 8_000
/** builtin.md: 1–32768 chars, values outside the range clamp to the boundary. */
export const FETCH_MAX_CHARS = 32_768
export const FETCH_MAX_LINKS = 50

export const FetchInputSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  maxChars: z.number().int().optional(),
})
export type FetchInput = z.infer<typeof FetchInputSchema>

export function createFetchTool(): Tool<FetchInput> {
  return {
    name: 'fetch',
    description: 'Fetch an http(s) URL and return its title, a markdown extract and outbound links.',
    inputSchema: FetchInputSchema,
    capability: { effect: 'network', scope: 'outside' },
    concurrentSafe: () => true,
    async execute(input, ctx) {
      const maxChars = Math.min(
        FETCH_MAX_CHARS,
        Math.max(1, input.maxChars ?? FETCH_DEFAULT_MAX_CHARS),
      )
      const deadline = AbortSignal.timeout(FETCH_TIMEOUT_MS)
      const signal = AbortSignal.any([ctx.signal, deadline])
      // Bound local alias: the port's method is invoked through an alias so
      // the core carries no direct global-network call (boundary gate).
      const send = ctx.ports.http.fetch.bind(ctx.ports.http)
      let response: HttpResponse
      try {
        response = await send(input.url, undefined, signal)
      } catch (error: unknown) {
        return fetchFailure(input.url, error, ctx.signal)
      }
      if (response.status < 200 || response.status > 299) {
        return {
          ok: false,
          error: {
            code: 'FETCH_HTTP_ERROR',
            message: `the fetch of "${input.url}" failed with HTTP status ${String(response.status)}`,
          },
        }
      }
      const extract = extractSummary(response.body, maxChars)
      return {
        ok: true,
        output: {
          url: input.url,
          title: extractTitle(response.body),
          summary: extract.summary,
          links: extractLinks(response.body, input.url, FETCH_MAX_LINKS),
          truncated: extract.truncated,
        },
      }
    },
    target: (input) => input.url,
    summarize: (output) => {
      const shaped = output as { url?: unknown; title?: unknown }
      const url = typeof shaped.url === 'string' ? shaped.url.slice(0, 96) : ''
      const title = typeof shaped.title === 'string' ? shaped.title.slice(0, 20) : ''
      return `fetched ${url} ("${title}")`
    },
  }
}

/**
 * Maps a port rejection onto the tool's error codes. The deadline signal is
 * the only abort source besides the turn, so an `ABORTED` rejection while the
 * turn signal is clean means the 30 s deadline fired (FETCH_TIMEOUT); a
 * turn-cancelled request surfaces as CANCELLED (the runner discards the
 * result and closes the call out as CANCELLED regardless, S-02 E10/R11).
 */
function fetchFailure(url: string, error: unknown, turnSignal: AbortSignal): ToolResult {
  if ((error as { code?: unknown }).code === 'ABORTED') {
    if (turnSignal.aborted) {
      return {
        ok: false,
        error: { code: 'CANCELLED', message: `the fetch of "${url}" was cancelled` },
      }
    }
    return {
      ok: false,
      error: {
        code: 'FETCH_TIMEOUT',
        message: `the fetch of "${url}" timed out after ${String(FETCH_TIMEOUT_MS)} ms`,
      },
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: { code: 'FETCH_NETWORK_FAILED', message: `the fetch of "${url}" failed: ${message}` },
  }
}
