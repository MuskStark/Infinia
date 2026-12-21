import { LearningError, type LearningPort, type LearningResponse } from '@infinia/v2-protocol'

/**
 * The `LearningPort` implementation (specs/happylearning S-29): one HTTP
 * round-trip over the platform's global `fetch` with `redirect: 'manual'`,
 * so a 302 comes back as a response (the engine classifies it as
 * SESSION_EXPIRED, R16) instead of being followed. Request headers pass
 * through verbatim — they carry the Cookie — and are never included in an
 * error message. The body decodes with the platform's character set: the
 * `Content-Type` charset when present, else strict UTF-8, else GB18030
 * (specs/happylearning R16). Network-level failures and the timeout reject
 * as `PLATFORM_UNREACHABLE`.
 */

/** Options of the node learning port; every field is injectable for tests. */
export interface NodeLearningPortOptions {
  /** Single-request deadline in milliseconds (specs/happylearning R16: 30 s). */
  timeoutMs?: number
  /** Injectable fetch — the adapter never touches a global in tests. */
  fetch?: typeof fetch
}

/** The default single-request deadline (specs/happylearning R16). */
export const LEARNING_DEFAULT_TIMEOUT_MS = 30_000

/** Reads the `charset` parameter of a Content-Type header; null when absent. */
function charsetOf(contentType: string | null): string | null {
  if (contentType === null) return null
  const match = /charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType)
  return match === null ? null : (match[1] ?? null)
}

/**
 * Decodes the response body (specs/happylearning R16): the declared charset
 * first when one is present (an unknown label falls through), then strict
 * UTF-8, then GB18030 — the platform answers UTF-8 but some old interfaces
 * answer GBK.
 */
function decodeBody(contentType: string | null, bytes: Uint8Array): string {
  const charset = charsetOf(contentType)
  if (charset !== null) {
    try {
      return new TextDecoder(charset).decode(bytes)
    } catch {
      // unknown charset label — fall through to the UTF-8/GB18030 ladder
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

/** The response headers as a plain table; names lowercased (port contract). */
function headersOf(response: Response): Record<string, string> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value
  })
  return headers
}

/** The message of a thrown error, through `Error` and non-`Error` throws alike. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createNodeLearningPort(options: NodeLearningPortOptions = {}): LearningPort {
  const timeoutMs = options.timeoutMs ?? LEARNING_DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis)
  return {
    async fetch(request, signal): Promise<LearningResponse> {
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
      const abortFromOutside = (): void => {
        controller.abort()
      }
      signal?.addEventListener('abort', abortFromOutside)
      try {
        const init: RequestInit = {
          method: request.method,
          headers: request.headers,
          redirect: 'manual',
          signal: controller.signal,
        }
        if (request.body !== undefined) init.body = request.body
        const response = await fetchImpl(request.url, init)
        const bytes = await response.arrayBuffer()
        return {
          status: response.status,
          headers: headersOf(response),
          body: decodeBody(response.headers.get('content-type'), new Uint8Array(bytes)),
        }
      } catch (error) {
        // A caller-initiated cancellation stays the caller's error; only the
        // port's own failures map onto the unreachable surface. The message
        // never includes the request or its headers (they carry the Cookie).
        if (signal?.aborted) throw error
        if (timedOut) {
          throw new LearningError('PLATFORM_UNREACHABLE', `learning platform request timed out after ${String(timeoutMs)} ms`)
        }
        throw new LearningError('PLATFORM_UNREACHABLE', `learning platform request failed: ${messageOf(error)}`)
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abortFromOutside)
      }
    },
  }
}
