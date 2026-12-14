import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { listProviderModels } from '@infinia/v2-adapters'

/**
 * Upstream trace (2026-12-04 补, development only): with
 * `INFINIA_TRACE_DIR` set, every request the host sends to a model vendor
 * and the raw response it gets back are written to that directory, one pair
 * per call (`NNN-request.json` / `NNN-response.txt`). Vendor quirks — text
 * tool calls, `reasoning_content` replay rules, error shapes — are only
 * visible in the raw wire text, which the adapters deliberately never log.
 *
 * Secrets stay out: header values are written only for a small non-secret
 * allowlist (`content-type`, `accept`, `user-agent`, `anthropic-version`);
 * every other value — `authorization`, `x-api-key`, `x-goog-api-key` and a
 * provider's custom write-only `headers` — is replaced by `***`, and a URL's
 * query string is dropped. The response is read from a clone, so the stream
 * the adapter consumes is untouched. Never enabled for a packaged build.
 */

type FetchLike = Parameters<typeof listProviderModels>[1]
type FetchResponse = Awaited<ReturnType<FetchLike>>

/**
 * Header names whose values may be written verbatim (non-secret protocol
 * metadata). EVERY other value — the three credentials and, since the review,
 * a provider's custom write-only `headers` (RULES.md R48: the log must never
 * carry header values) — is replaced by `***`
 * (〔2026-12-13 补 · 代码审查〕).
 */
const PLAINTEXT_HEADERS = new Set(['content-type', 'accept', 'user-agent', 'anthropic-version'])

function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    out[name] = PLAINTEXT_HEADERS.has(name.toLowerCase()) ? value : '***'
  }
  return out
}

function prettyBody(body: string | undefined): unknown {
  if (body === undefined) return undefined
  try {
    return JSON.parse(body) as unknown
  } catch {
    return body
  }
}

/**
 * Wrap a fetch so each call is traced into `dir`. Failures of the trace
 * itself (an unwritable directory, a body that cannot be cloned) are
 * swallowed: tracing must never break the request it observes.
 */
export function tracingFetch(fetchLike: FetchLike, dir: string): FetchLike {
  let seq = 0
  return async (url, init) => {
    const index = (seq += 1)
    const stem = String(index).padStart(3, '0')
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, `${stem}-request.json`),
        JSON.stringify(
          { url: url.split('?')[0] ?? url, method: init.method, headers: redactHeaders(init.headers), body: prettyBody(init.body) },
          null,
          2,
        ),
      )
    } catch {
      // ignore
    }
    const response: FetchResponse = await fetchLike(url, init)
    try {
      // The real fetch returns a `Response`; a test double without `clone`
      // is simply not traced.
      const clone = (response as unknown as { clone?: () => { text(): Promise<string> } }).clone?.()
      if (clone !== undefined) {
        void clone
          .text()
          .then((text) => {
            writeFileSync(join(dir, `${stem}-response.txt`), `status ${response.status}\n\n${text}`)
          })
          .catch(() => undefined)
      }
    } catch {
      // ignore
    }
    return response
  }
}

/**
 * The host's fetch, tracing when `INFINIA_TRACE_DIR` names a directory.
 * An unset or blank variable returns the plain fetch.
 */
export function hostFetchWithTrace(plain: FetchLike, traceDir: string | undefined): FetchLike {
  const dir = traceDir?.trim()
  return dir === undefined || dir === '' ? plain : tracingFetch(plain, join(dir, `trace-${Date.now()}`))
}
