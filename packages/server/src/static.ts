import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'

import fastifyStatic from '@fastify/static'

import type { FastifyInstance, FastifyReply } from 'fastify'

import { isApiRequestPath } from './api-path.js'

/**
 * Static hosting (card R2.1 + the host-token card): serves one directory
 * (`packages/web/dist` in production, passed in by the composition root for
 * `infinia --web`) with the SPA fallback to `index.html`, and injects the host
 * bootstrap `window.__INFINIA__ = { baseUrl, token }` into every HTML response
 * so the hosted bundle authenticates without extra configuration — the web app
 * reads it in `packages/web/src/app/host.ts`. Injection happens at response
 * time: JSON-escaped against script breakout, `text/html` responses only,
 * `/api/*` never touched.
 *
 * `wildcard: true` (§9.4 walkthrough fix 2): every GET/HEAD path is resolved
 * against the disk at request time, so a rebuilt web bundle's new hashed
 * filenames are served without restarting the host (`wildcard: false` used to
 * enumerate the directory once at boot and 404 the new names). Missing files
 * reach the app-level not-found handler (`app.ts`), which answers
 * extension-less document paths with the SPA fallback (`isSpaDocumentPath`)
 * and everything else — unknown `/api/v1` paths, missing assets — with the
 * error envelope (§9.4 walkthrough fix 1: falling back to HTML for a missing
 * asset is what made modules refuse to load).
 *
 * ETags (specs/http R47): the validator is a SHA-256 hash of the file bytes —
 * `@fastify/send`'s built-in weak ETag is size(+mtime)-based, so an `index.html`
 * rebuilt to the same size within the same mtime tick revalidated 304 and kept
 * a stale bundle pinned in open tabs. `etag: false` turns the weak validator
 * off; the `onRequest` hook below hashes the bytes (cached per file stat) and
 * owns the whole If-None-Match contract: match → 304, otherwise 200 with the
 * strong ETag on the response.
 */

/**
 * True when the request path looks like an SPA document route: its final
 * segment carries no file extension, so the fallback may answer `index.html`.
 * A path with an extension (`/assets/nope.js`) is an asset and must 404.
 */
export function isSpaDocumentPath(url: string): boolean {
  const queryAt = url.indexOf('?')
  const path = queryAt === -1 ? url : url.slice(0, queryAt)
  const hashAt = path.indexOf('#')
  const clean = hashAt === -1 ? path : path.slice(0, hashAt)
  const lastSlash = clean.lastIndexOf('/')
  const lastSegment = lastSlash === -1 ? clean : clean.slice(lastSlash + 1)
  return !/\.[A-Za-z0-9]+$/.test(lastSegment)
}

/** The inline `<script>` that seeds `window.__INFINIA__` for the web app. */
export function hostBootstrapScript(token: string): string {
  // JSON.stringify escapes quotes and backslashes; the extra replacements
  // keep `<`, `>`, `&` and the Unicode line separators from breaking out of
  // the inline script element. Each replacement is a valid JSON escape, so
  // the value the web app parses back is unchanged.
  const payload = JSON.stringify({ baseUrl: '', token })
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
  return `<script>window.__INFINIA__=${payload}</script>`
}

/**
 * Injects the bootstrap script immediately before `</head>` (case
 * insensitive); a document without a head still gets the script, prepended,
 * so the bundle never silently falls back to token-less mode.
 */
export function injectHostBootstrap(html: string, token: string): string {
  const script = hostBootstrapScript(token)
  const headClose = /<\/head>/i.exec(html)
  if (headClose === null) return `${script}${html}`
  return `${html.slice(0, headClose.index)}${script}${html.slice(headClose.index)}`
}

function isHtmlReply(reply: FastifyReply): boolean {
  const contentType = reply.getHeader('content-type')
  return typeof contentType === 'string' && contentType.startsWith('text/html')
}

/**
 * Strong ETag (specs/http R47): SHA-256 of the bytes, in quoted strong form.
 * Unlike the weak size+mtime validator it moves whenever the bytes move, so a
 * rebuilt bundle can never revalidate as unchanged.
 */
export function strongEtagOf(bytes: string | Buffer): string {
  return `"${createHash('sha256').update(bytes).digest('hex')}"`
}

/** One cached content hash, valid while the file's stat stays put. */
interface EtagCacheEntry {
  etag: string
  mtimeMs: number
  sizeBytes: number
}

/**
 * Content hashes of served files, keyed by absolute path and invalidated by
 * any stat change — a rebuilt bundle re-hashes on its first request, an
 * unchanged file never re-reads. Bounded: a rebuild's orphaned old asset
 * names eventually evict the oldest entries.
 */
class EtagCache {
  readonly #entries = new Map<string, EtagCacheEntry>()

  of(file: string): string {
    const stat = statSync(file)
    const cached = this.#entries.get(file)
    if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
      return cached.etag
    }
    const bytes = readFileSync(file)
    const entry: EtagCacheEntry = {
      etag: strongEtagOf(bytes),
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
    }
    if (this.#entries.size >= 2048) {
      const oldest = this.#entries.keys().next().value
      if (oldest !== undefined) this.#entries.delete(oldest)
    }
    this.#entries.set(file, entry)
    return entry.etag
  }
}

/**
 * Resolves a request URL to an existing file inside `rootDir`, or `null`:
 * query/hash stripped, percent-escapes decoded, directory paths answered by
 * their `index.html`, everything else must stay inside the root (traversal
 * rejected). `null` hands the request to the normal pipeline (asset 404, SPA
 * fallback).
 */
function resolveStaticFile(rootDir: string, url: string): string | null {
  const queryAt = url.indexOf('?')
  const hashAt = url.indexOf('#')
  let cut = queryAt === -1 ? hashAt : hashAt === -1 ? queryAt : Math.min(queryAt, hashAt)
  if (cut === -1) cut = url.length
  let pathname = url.slice(0, cut)
  try {
    pathname = decodeURIComponent(pathname)
  } catch {
    return null
  }
  if (pathname === '' || pathname.endsWith('/')) pathname += 'index.html'
  if (pathname.includes('\0')) return null
  const root = resolve(rootDir)
  const file = resolve(root, '.' + (pathname.startsWith('/') ? pathname : `/${pathname}`))
  if (file !== root && !file.startsWith(root + sep)) return null
  try {
    if (!statSync(file).isFile()) return null
  } catch {
    return null
  }
  return file
}

/** An `If-None-Match` list containing the etag (or the `*` wildcard). */
function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false
  for (const candidate of header.split(',')) {
    const token = candidate.trim()
    if (token === '*' || token === etag) return true
  }
  return false
}

/** A file body from `@fastify/static`: an async iterable of byte chunks. */
interface StreamPayload {
  [Symbol.asyncIterator](): AsyncIterator<unknown>
  destroy?(): void
}

function isStreamPayload(payload: unknown): payload is StreamPayload {
  return typeof payload === 'object' && payload !== null && Symbol.asyncIterator in payload
}

/** Buffers a streamed file body so the bootstrap can be injected. */
async function streamToText(payload: StreamPayload): Promise<string> {
  const chunks: string[] = []
  try {
    for await (const chunk of payload) {
      chunks.push(Buffer.from(chunk as Uint8Array).toString('utf8'))
    }
  } finally {
    payload.destroy?.()
  }
  return chunks.join('')
}

/**
 * `token` is the value injected into hosted HTML, or `null` to host the
 * bundle WITHOUT the bootstrap (a non-loopback bind, 〔2026-12-13 补 · 代码
 * 审查〕): the page itself is served without authentication, so a token in it
 * would be readable by anyone who can reach the port. A token-less deployment
 * is API-only behind the `Authorization` header.
 */
export function registerStaticHosting(app: FastifyInstance, rootDir: string, token: string | null): void {
  const etagCache = new EtagCache()
  app.register(fastifyStatic, {
    root: rootDir,
    index: 'index.html',
    // Per-request disk lookup (§9.4 fix 2): files that appear after boot —
    // a rebuilt bundle's new hashed names — are served without a restart.
    // Missing paths land in the app's not-found handler, which keeps the
    // SPA fallback (document paths) and the error envelope (everything else).
    wildcard: true,
    // R47: the weak size+mtime ETag is off — the `onRequest` hook below owns
    // the validator (SHA-256 of the file bytes) and the 304 contract.
    etag: false,
  })

  // Request-time conditional handling (specs/http R47): every GET/HEAD for a
  // file that exists in the hosted directory carries the strong content ETag;
  // a matching `If-None-Match` is answered with 304 right here — before the
  // static plugin runs, so no stale size-based revalidation can ever 304 a
  // rebuilt bundle into an open tab. `/api/*` is never touched.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return
    if (isApiRequestPath(request.url)) return
    const file = resolveStaticFile(rootDir, request.url)
    if (file === null) return
    let etag: string
    try {
      etag = etagCache.of(file)
    } catch {
      return // Vanished between resolution and hash: let the pipeline 404 it.
    }
    reply.header('etag', etag)
    if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) {
      void reply.code(304).send()
    }
  })

  // Response-time injection: GET/HEAD document requests outside `/api/*`
  // whose answer is HTML (the root route and the SPA fallback alike) carry
  // the bootstrap; every other payload passes through untouched.
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return payload
    if (isApiRequestPath(request.url)) return payload
    if (token === null) return payload
    if (!isHtmlReply(reply)) return payload
    if (typeof payload === 'string') return injectHostBootstrap(payload, token)
    if (isStreamPayload(payload)) return injectHostBootstrap(await streamToText(payload), token)
    return payload
  })
}
