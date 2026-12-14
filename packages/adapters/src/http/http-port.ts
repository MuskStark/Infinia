/// <reference types="node" />

import type { GuardedHttpInit, HttpInit, HttpPort, HttpResponse } from '@infinia/v2-protocol'

import type { GuardedLookup, GuardedRequestFactory } from '../store/guarded-http.js'
import { createGuardedHttp } from '../store/guarded-http.js'

/**
 * Node implementation of the HTTP port (plan R1.10, card 核心补全 item 7):
 * the port the `fetch` and `search-web` tools — and anything else the model
 * drives — reach the network through. Text-only by the port's design,
 * resolves on every HTTP status so tools can report them; network-level
 * failures reject with an `Error` carrying a `code`.
 *
 * 〔2026-12-13 补 · 代码审查〕 it is GUARDED: the transport is the store's
 * `createGuardedHttp` (specs/store R2), so loopback, private, link-local and
 * reserved targets are refused before any request and the vetted address is
 * pinned into the connection; redirects are followed by this port, at most
 * `MAX_REDIRECTS` times, and every hop is vetted again — a public page that
 * redirects to `http://127.0.0.1:<port>/` (the host's own page, which
 * carries the bootstrap token) used to be fetched without complaint.
 * Rejection codes: `URL_REJECTED`, `ADDRESS_REFUSED`, `REDIRECT_LIMIT`,
 * `HTTP_METHOD_UNSUPPORTED`, `NETWORK_FAILED`, `UPSTREAM_TIMEOUT`, `ABORTED`.
 */

/** Redirects this port follows at most (the platform default). */
export const MAX_REDIRECTS = 5

/**
 * Backstop deadline of one request; the tools hand the port a deadline
 * signal (the `fetch` tool: 30 s), so this only covers a caller that passes
 * none.
 */
export const DEFAULT_TIMEOUT_MS = 120_000

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** Headers that must not survive a redirect to another origin. */
const ORIGIN_SCOPED_HEADERS: ReadonlySet<string> = new Set(['authorization', 'cookie', 'proxy-authorization'])

export interface NodeHttpPortOptions {
  /** Resolver for the private-address vetting; default `node:dns`. */
  lookup?: GuardedLookup
  /** Underlying request factory; tests stub it to avoid the network. */
  fetchImpl?: GuardedRequestFactory
}

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code })
}

function parseTargetUrl(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw codedError('URL_REJECTED', `not a valid URL: ${String(url)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw codedError('URL_REJECTED', `only http and https URLs are allowed: ${String(url)}`)
  }
  return parsed
}

function toHttpResponse(response: { status: number; headers: Record<string, string>; body: Uint8Array }): HttpResponse {
  return { status: response.status, headers: response.headers, body: Buffer.from(response.body).toString('utf8') }
}

export function createNodeHttpPort(options: NodeHttpPortOptions = {}): HttpPort {
  const transport = createGuardedHttp({
    ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
    ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
  })
  return {
    async fetch(url: string, init?: HttpInit, signal?: AbortSignal): Promise<HttpResponse> {
      let target = parseTargetUrl(url)
      // `HEAD` travels as a GET through the binary transport; the tools read
      // only the status and body of ordinary requests.
      let method = (init?.method ?? 'GET').toUpperCase()
      let headers: Record<string, string> = { ...(init?.headers ?? {}) }
      let body: string | undefined = init?.body
      for (let hop = 0; ; hop += 1) {
        if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
          throw codedError('HTTP_METHOD_UNSUPPORTED', `method ${JSON.stringify(method)} is not supported by the http port`)
        }
        const request: GuardedHttpInit = {
          method: method === 'POST' ? 'POST' : 'GET',
          headers,
          ...(body === undefined ? {} : { body: Buffer.from(body, 'utf8') }),
          allowPrivate: false,
          timeoutMs: DEFAULT_TIMEOUT_MS,
        }
        const response = await transport.request(target.toString(), request, signal)
        if (!REDIRECT_STATUSES.has(response.status)) return toHttpResponse(response)
        const location = response.headers['location']
        if (location === undefined) return toHttpResponse(response)
        if (hop >= MAX_REDIRECTS) {
          throw codedError('REDIRECT_LIMIT', `more than ${String(MAX_REDIRECTS)} redirects from ${url}`)
        }
        let next: URL
        try {
          next = new URL(location, target)
        } catch {
          throw codedError('URL_REJECTED', `redirect target is not a valid URL: ${location}`)
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') {
          throw codedError('URL_REJECTED', `redirect target is not an http(s) URL: ${location}`)
        }
        if (next.origin !== target.origin) {
          // Credentials never follow a redirect onto another origin.
          headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !ORIGIN_SCOPED_HEADERS.has(name.toLowerCase())))
        }
        if (response.status === 303 || ((response.status === 301 || response.status === 302) && method !== 'GET' && method !== 'HEAD')) {
          method = 'GET'
          body = undefined
          headers = Object.fromEntries(
            Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'content-type' && name.toLowerCase() !== 'content-length'),
          )
        }
        target = next
      }
    },
  }
}
