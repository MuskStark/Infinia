import type { ProviderType } from '@infinia/v2-protocol'

import { rewriteAnthropicEventStreamResponse } from './anthropic-compat.js'
import { surfaceBusinessBody } from './business-body.js'
import { applyCompatRules } from './compat-rules.js'
import { fillEmptyReasoningContent } from './reasoning-replay.js'

/**
 * Structural fetch/response subset the chat adapters accept (S-06 R10: the
 * global `fetch` is never read) and the `Retry-After` header parser shared by
 * chat failures and model listing. Split out of the deleted hand-written SSE
 * module when the transport moved onto the AI SDK (2026-12-03 改); the
 * implementations behind this contract (global fetch, test scripted fetch)
 * return real `Response` instances. 〔2026-12-04 补〕 The SDK-side fetch
 * adapter moved here from `ai-sdk-port.ts` (which sits at the 500-line gate):
 * on the openai-compatible wire it applies the R15 empty-field fill, the R21
 * selected compat rules and the R18 business-body inspection; other provider
 * types pass the body through untouched. 〔2026-12-04 补〕 On the anthropic
 * wire, 2xx `text/event-stream` responses flow through the S-06 R23 compat
 * rewrite (E51–E54) before the SDK parses them; every other response is
 * returned untouched. 〔2026-12-04 补，R25〕 the provider's custom `headers`
 * ride as `extraHeaders` and are merged into every request's headers
 * (`mergeExtraHeaders`; Authorization/Content-Type stay protected).
 */

/** Structural subset of the global `fetch` the adapters accept (S-06 R10). */
export type FetchLike = (
  url: string,
  // `body` is optional: a GET must not carry one (the global fetch rejects it).
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<FetchResponseLike>

/** Structural subset of the global `Response`. */
export interface FetchResponseLike {
  readonly ok: boolean
  readonly status: number
  readonly headers: { get(name: string): string | null }
  readonly body: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>
      releaseLock(): void
    }
  } | null
  text(): Promise<string>
}

/** `Retry-After` in delta-seconds or HTTP-date → milliseconds (S-06 R6). */
export function parseRetryAfterHeader(value: string | null, nowMs: number): number | null {
  if (value === null || value === '') return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && value.trim() !== '') {
    return seconds >= 0 ? Math.round(seconds * 1000) : null
  }
  const dateMs = Date.parse(value)
  if (Number.isNaN(dateMs)) return null
  return Math.max(0, dateMs - nowMs)
}

/**
 * S-06 R25〔2026-12-04 补〕 (E57): merge a provider's custom headers into the
 * adapter-constructed defaults. Applied last, so a custom name wins over a
 * default of the same name — except `Authorization` and `Content-Type`
 * (case-insensitive): those always keep the adapter's own values, so custom
 * headers can never forge the auth or change the body type. Never logged.
 */
export function mergeExtraHeaders(
  headers: Record<string, string>,
  extraHeaders: Record<string, string> | undefined,
): Record<string, string> {
  if (extraHeaders === undefined) return headers
  const merged = { ...headers }
  for (const [name, value] of Object.entries(extraHeaders)) {
    const lower = name.toLowerCase()
    if (lower === 'authorization' || lower === 'content-type') continue
    merged[name] = value
  }
  return merged
}

/**
 * Adapt the injected `FetchLike` to the AI SDK's `fetch` slot. The instances
 * behind `FetchLike` (global fetch, test scripted fetch) return real `Response`
 * objects, so the response is passed through under the full type; the request
 * side is converted field by field. On the openai-compatible wire the S-06
 * R15 empty-field fill runs over the serialized JSON body (DeepSeek 2026-12-04
 * rule, E28) after the R21 selected compat rules, and R18 inspects non-SSE 2xx
 * JSON bodies for terminal business markers; on the anthropic wire, 2xx
 * `text/event-stream` responses flow through the S-06 R23 compat rewrite
 * (E51–E54) before the SDK parses them; other responses pass through
 * untouched.
 */
export function toAiSdkFetch(
  fetcher: FetchLike,
  providerType: ProviderType,
  compat: readonly string[] | undefined,
  extraHeaders: Record<string, string> | undefined,
): typeof globalThis.fetch {
  return async (input, init) => {
    const headers: Record<string, string> = {}
    const initHeaders = init?.headers
    if (initHeaders instanceof Headers) initHeaders.forEach((value, key) => (headers[key] = value))
    else if (Array.isArray(initHeaders)) for (const [key, value] of initHeaders) headers[key] = value
    else if (initHeaders !== undefined) {
      for (const [key, value] of Object.entries(initHeaders)) headers[key] = String(value)
    }
    // R25: the provider's custom headers merge last; Authorization and
    // Content-Type keep the SDK's values (see mergeExtraHeaders).
    const withExtra = mergeExtraHeaders(headers, extraHeaders)
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const rawBody = typeof init?.body === 'string' ? init.body : undefined
    const body =
      rawBody !== undefined && providerType === 'openai-compatible'
        ? fillEmptyReasoningContent(applyCompatRules(rawBody, compat))
        : rawBody
    const response = await fetcher(url, {
      method: init?.method ?? 'GET',
      headers: withExtra,
      ...(body !== undefined ? { body } : {}),
      signal: init?.signal ?? new AbortController().signal,
    })
    if (providerType === 'openai-compatible') return surfaceBusinessBody(response as unknown as Response)
    if (providerType === 'anthropic') return rewriteAnthropicEventStreamResponse(response as unknown as Response)
    return response as unknown as Response
  }
}
