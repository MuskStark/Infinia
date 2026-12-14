/// <reference types="node" />

/**
 * HTTP port (plan R1.10): the `fetch` and `search-web` tools reach the network
 * only through this port, so the core never calls global `fetch`. Text-only by
 * design — tools consume documents, not binary payloads.
 */

export interface HttpInit {
  /** Defaults to `'GET'`. */
  method?: string
  /** Request headers; implementations send them verbatim. */
  headers?: Record<string, string>
  /** Request body as UTF-8 text (e.g. a JSON document). */
  body?: string
}

export interface HttpResponse {
  /** HTTP status code, including non-2xx — the port never throws on status. */
  status: number
  /** Response headers with lowercased names. */
  headers: Record<string, string>
  /** Response body decoded as UTF-8 text. */
  body: string
}

/**
 * The HTTP port. Implementations follow redirects by default, decode the body
 * as text, and must honor `signal`: an aborted request rejects with an
 * `Error` whose `code` is `'ABORTED'`. Network-level failures reject; HTTP
 * error statuses resolve normally so tools can report them (R1.10).
 */
export interface HttpPort {
  fetch(url: string, init?: HttpInit, signal?: AbortSignal): Promise<HttpResponse>
}
