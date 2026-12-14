import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { promises as dnsPromises } from 'node:dns'

import type { GuardedHttpInit, GuardedHttpPort, GuardedHttpResponse } from '@infinia/v2-protocol'

/**
 * Guarded binary HTTP transport (card R10.9, specs/store S-12 R2/R3): the
 * private-address policy runs before any request, the vetted address is
 * pinned into the connection (DNS-rebinding defence), 3xx comes back as-is,
 * deadline and 24 MiB body cap honoured; rejections carry a `code` of
 * `URL_REJECTED` / `ADDRESS_REFUSED` / `NETWORK_FAILED` / `UPSTREAM_TIMEOUT`
 * / `ABORTED`; `lookup` and `fetchImpl` are injectable for tests.
 */

/** One resolved address of the target host. */
export interface ResolvedAddress { address: string; family: number }

/** Hostname resolver for the private-address vetting (default `node:dns`). */
export type GuardedLookup = (host: string) => Promise<ResolvedAddress[]>

/** The slice of `http.IncomingMessage` the guarded transport consumes. */
export interface GuardedResponseStream {
  statusCode?: number | undefined
  headers: http.IncomingHttpHeaders
  on(event: 'data', listener: (chunk: Buffer) => void): void
  on(event: 'end', listener: () => void): void
  on(event: 'error', listener: (error: Error) => void): void
  /** Tearing the response down aborts the underlying request as well. */
  destroy(error?: Error): void
}

/** The slice of `http.ClientRequest` the guarded transport drives. */
export interface GuardedRequestHandle {
  on(event: 'error', listener: (error: Error) => void): void
  end(body?: Uint8Array): void
  destroy(error?: Error): void
}

/** Connection options for the factory; `lookup` pins the vetted address. */
export interface GuardedRequestOptions {
  method: string
  headers: Record<string, string>
  lookup: http.RequestOptions['lookup']
}

/** Injectable request factory (default: `node:http`/`node:https` request). */
export type GuardedRequestFactory = (
  url: URL,
  options: GuardedRequestOptions,
  onResponse: (response: GuardedResponseStream) => void,
) => GuardedRequestHandle

export interface GuardedHttpOptions {
  /** Resolver for the private-address vetting (S-12 R2); default `node:dns`. */
  lookup?: GuardedLookup
  /** Underlying request factory; tests stub it to avoid the network. */
  fetchImpl?: GuardedRequestFactory
}

const MAX_BODY_BYTES = 24 * 1024 * 1024

function guardedError(code: string, message: string): Error {
  return Object.assign(new Error(`${code}: ${message}`), { code })
}

const defaultLookup: GuardedLookup = async (host) =>
  (await dnsPromises.lookup(host, { all: true })).map((entry) => ({ address: entry.address, family: entry.family }))

const nodeRequestFactory: GuardedRequestFactory = (url, options, onResponse) => {
  const transport = url.protocol === 'https:' ? https : http
  const init = { method: options.method, headers: options.headers, ...(options.lookup === undefined ? {} : { lookup: options.lookup }) }
  return transport.request(url, init, (response) => onResponse(response))
}

function parseIpv4(text: string): number[] | null {
  const pieces = text.split('.')
  const octets = pieces.length === 4 ? pieces.map((piece) => (/^\d{1,3}$/.test(piece) ? Number(piece) : -1)) : []
  return octets.length === 4 && octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null
}

/**
 * S-12 R2 refusal table for IPv4. 〔2026-12-13 补 · 代码审查〕 completed it
 * with the ranges the first version missed: "this network" (0/8), shared
 * address space / CGNAT (100.64/10), benchmarking (198.18/15), IETF protocol
 * assignments (192.0.0/24), multicast (224/4) and reserved (240/4).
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
    const segments = side.split(':')
    const groups: number[] = []
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index] ?? ''
      const octets = segment.includes('.') ? parseIpv4(segment) : null
      if (octets !== null && index === segments.length - 1) groups.push(((octets[0] ?? 0) << 8) | (octets[1] ?? 0), ((octets[2] ?? 0) << 8) | (octets[3] ?? 0))
      else if (octets === null && /^[0-9a-fA-F]{1,4}$/.test(segment)) groups.push(Number.parseInt(segment, 16))
      else return null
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
 * S-12 R2 refusal table; IPv4-mapped IPv6 is judged by its inner IPv4;
 * unparsable input fails closed. Exported for the table-driven test.
 */
export function isRefusedAddress(address: string): boolean {
  const kind = net.isIP(address)
  if (kind === 4) {
    const octets = parseIpv4(address)
    return octets === null || isRefusedIpv4(octets)
  }
  if (kind !== 6) return true
  const groups = parseIpv6Groups(address)
  if (groups === null) return true
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups
  const tail = [g1, g2, g3, g4, g5, g6, g7]
  if (g0 === 0 && tail.every((group) => group === 0)) return true // ::
  if (g0 === 0 && g7 === 1 && tail.slice(0, 6).every((group) => group === 0)) return true // ::1
  const innerIpv4 = (): number[] => [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]
  if (g0 === 0 && g5 === 0xffff && [g1, g2, g3, g4].every((group) => group === 0)) {
    return isRefusedIpv4(innerIpv4()) // ::ffff:a.b.c.d
  }
  // 64:ff9b::/96, the NAT64 well-known prefix: judged by the IPv4 it embeds
  // (〔2026-12-13 补 · 代码审查〕), so a public IPv4 stays reachable over NAT64.
  if (g0 === 0x64 && g1 === 0xff9b && [g2, g3, g4, g5].every((group) => group === 0)) {
    return isRefusedIpv4(innerIpv4())
  }
  // fc00::/7 unique local, fe80::/10 link-local, fec0::/10 deprecated site-local.
  return (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0
}

function parseHttpUrl(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw guardedError('URL_REJECTED', `not a valid URL: ${url}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw guardedError('URL_REJECTED', `only http and https URLs are allowed: ${url}`)
  }
  return parsed
}

/** Every address the host resolves to (or the bare IP literal) must be public. */
async function vettedAddress(hostname: string, lookup: GuardedLookup): Promise<ResolvedAddress> {
  const bare = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
  const kind = net.isIP(bare)
  let candidates: ResolvedAddress[]
  try {
    candidates = kind === 4 || kind === 6 ? [{ address: bare, family: kind }] : await lookup(hostname)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw guardedError('NETWORK_FAILED', `dns lookup failed for ${hostname}: ${message}`)
  }
  if (candidates.some((candidate) => isRefusedAddress(candidate.address))) {
    throw guardedError('ADDRESS_REFUSED', `host ${hostname} resolves to a refused address`)
  }
  const first = candidates[0]
  if (first === undefined) throw guardedError('NETWORK_FAILED', `dns lookup returned no addresses for ${hostname}`)
  return first
}

function lowerHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) result[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value
  }
  return result
}

/**
 * The `lookup` Node's http client is given in place of `dns.lookup`: it
 * answers with the one vetted address, in the shape the client asks for.
 * Node requests `{ all: true }` (happy eyeballs) and then wants an array —
 * answering with the bare `(address, family)` there fails the connection
 * with `ERR_INVALID_IP_ADDRESS`, so the default policy would refuse every
 * real request; the bare shape stays for a caller that does not ask `all`.
 */
export function pinnedLookup(pinned: ResolvedAddress): NonNullable<http.RequestOptions['lookup']> {
  return (_hostname, options, callback) => {
    if (options.all === true) {
      callback(null, [{ address: pinned.address, family: pinned.family }])
      return
    }
    callback(null, pinned.address, pinned.family)
  }
}

export function createGuardedHttp(options: GuardedHttpOptions = {}): GuardedHttpPort {
  const lookup = options.lookup ?? defaultLookup
  const requestFactory = options.fetchImpl ?? nodeRequestFactory
  return {
    async request(url, init, signal) {
      const parsed = parseHttpUrl(url)
      let activeRequest: GuardedRequestHandle | undefined
      let interrupted: 'timeout' | 'abort' | undefined
      let limitExceeded = false
      let settleFailure: ((error: Error) => void) | undefined
      const stop = (reason: 'timeout' | 'abort'): void => {
        interrupted = interrupted ?? reason
        activeRequest?.destroy()
        settleFailure?.(new Error(reason))
      }
      const failure = (error: unknown): Error => {
        const message = error instanceof Error ? error.message : String(error)
        if (interrupted === 'timeout') return guardedError('UPSTREAM_TIMEOUT', `request exceeded the ${String(init.timeoutMs)} ms deadline`)
        if (interrupted === 'abort') return guardedError('ABORTED', 'request aborted')
        if (limitExceeded) return guardedError('NETWORK_FAILED', 'response body exceeds the limit (24 MiB)')
        return guardedError('NETWORK_FAILED', message)
      }
      const timer = setTimeout(() => stop('timeout'), init.timeoutMs)
      const onAbort = (): void => stop('abort')
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        if (signal?.aborted === true) {
          interrupted = 'abort'
          throw failure(new Error('aborted'))
        }
        const pinned = init.allowPrivate === false ? await vettedAddress(parsed.hostname, lookup) : undefined
        if (interrupted !== undefined) throw failure(new Error('interrupted during address vetting'))
        return await new Promise<GuardedHttpResponse>((resolve, reject) => {
          settleFailure = (error) => { settleFailure = undefined; reject(failure(error)) }
          // The pinned lookup is the DNS-rebinding defence: SNI and certificate checks keep the hostname.
          const requestInit: GuardedRequestOptions = {
            method: init.method ?? 'GET',
            headers: init.headers ?? {},
            lookup: pinned === undefined ? undefined : pinnedLookup(pinned),
          }
          const request = requestFactory(parsed, requestInit, (response) => {
            const chunks: Buffer[] = []
            let total = 0
            response.on('data', (chunk) => {
              total += chunk.byteLength
              if (total <= MAX_BODY_BYTES) { chunks.push(chunk); return }
              limitExceeded = true
              response.destroy() // aborts the underlying request's socket as well
            })
            response.on('end', () => {
              if (limitExceeded) settleFailure?.(new Error('body limit'))
              else resolve({ status: response.statusCode ?? 0, headers: lowerHeaders(response.headers), body: Buffer.concat(chunks) })
            })
            response.on('error', (error) => settleFailure?.(error))
          })
          activeRequest = request
          request.on('error', (error) => settleFailure?.(error))
          request.end(init.body)
        })
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
    },
  }
}
