/// <reference types="node" />

import { createReadStream, lstatSync, statSync } from 'node:fs'
import path from 'node:path'


import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

/**
 * The release-asset downloads (specs/website「发布产物下载〔2026-12-13 补 ·
 * 对外服务〕」, R32, examples E21–E23): `GET /downloads/<version>/<file>`
 * serves the desktop release assets the deploy pipeline mirrored onto the
 * data volume (`<dataDir>/downloads/<version>/<file>`), so downloads come
 * from the cloud origin and never from GitHub — the users' networks cannot
 * always reach it. Only flat, regular, in-root files are served; anything
 * else reads as the not-found envelope, never as bytes, HTML or a listing.
 */

/** Media types by file extension (R32's table; everything else octet-stream). */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.appimage': 'application/x-executable',
  '.deb': 'application/vnd.debian.binary-package',
  '.dmg': 'application/x-apple-diskimage',
  '.exe': 'application/vnd.microsoft.portable-executable',
  '.gz': 'application/gzip',
  '.json': 'application/json',
  '.msi': 'application/x-msi',
  '.rpm': 'application/x-rpm',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
}

/** The media type for an extension the table does not name (and for `.ipk`). */
const DEFAULT_CONTENT_TYPE = 'application/octet-stream'

/** The one cache policy: the version in the path makes the address immutable. */
const DOWNLOAD_CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** The media type of `file`, by R32's extension table. */
export function contentTypeOf(file: string): string {
  const dot = file.lastIndexOf('.')
  const extension = dot === -1 ? '' : file.slice(dot).toLowerCase()
  return CONTENT_TYPES[extension] ?? DEFAULT_CONTENT_TYPE
}

/**
 * One flat path segment (R32): an ASCII letter or digit first, then letters,
 * digits, dots, dashes and underscores — no separators, no `.`/`..`, no
 * hidden names, nothing that could carry a traversal out of the root.
 */
function isFlatName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value)
}

/**
 * Resolves the request to a regular file inside `root`, or `null`: flat
 * names only, the resolved path must stay inside the root, and a symlink —
 * `lstat` sees the link itself, not its target — or any other non-regular
 * file reads as missing, so the linked-to bytes can never be handed out.
 */
function resolveDownloadFile(root: string, version: string, file: string): string | null {
  if (!isFlatName(version) || !isFlatName(file)) return null
  const rootResolved = path.resolve(root)
  const resolved = path.resolve(rootResolved, version, file)
  if (!resolved.startsWith(rootResolved + path.sep)) return null
  try {
    return lstatSync(resolved).isFile() ? resolved : null
  } catch {
    return null
  }
}

/** `bytes=a-b`, `bytes=a-` or `bytes=-n`: the inclusive byte range asked for, or null. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'unsatisfiable' {
  if (header === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null || (match[1] === '' && match[2] === '')) return null
  const [, from, to] = match as unknown as [string, string, string]
  if (from === '') {
    const suffix = Number(to)
    if (suffix === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(from)
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1)
  return start >= size || start > end ? 'unsatisfiable' : { start, end }
}

/** The macOS update feed of the release the site offers (Squirrel.Mac `releases.json`). */
const UPDATE_FEED_ROUTE = '/updates/releases.json'

/**
 * Registers the downloads route and the update feed route on the host (the
 * composition root's root).
 */
export function registerDownloadsRoutes(app: FastifyInstance, root: string, releaseVersion: string | null): void {
  // GET /downloads/:version/:file — 200 bytes, or the not-found envelope.
  // The parametric route outranks the site's `/*` wildcard, so a download
  // path can never fall through to the SPA document. The stream must be
  // RETURNED: `void reply.send(stream)` in an async handler races Fastify's
  // own reply handling and answers empty (found by the E21 test first run).
  // Fastify drops a manually-set Content-Length for streams (chunked); the
  // immutable cache and the version in the address carry the integrity.
  app.get('/downloads/:version/:file', async (request: FastifyRequest, reply: FastifyReply) => {
    const { version, file } = request.params as { version: string; file: string }
    const resolved = resolveDownloadFile(root, version, file)
    if (resolved === null) {
      void reply.code(404).send({
        error: { code: 'ROUTE_NOT_FOUND', message: `No download for ${request.method} ${request.url}` },
      })
      return
    }
    reply.header('content-type', contentTypeOf(file))
    reply.header('content-disposition', `attachment; filename="${file}"`)
    reply.header('cache-control', DOWNLOAD_CACHE_CONTROL)
    const size = statSync(resolved).size
    const range = parseRange(request.headers.range, size)
    if (range === 'unsatisfiable') {
      reply.header('content-range', `bytes */${String(size)}`)
      return reply.code(416).send()
    }
    // Installers run to hundreds of megabytes: a single byte range answers
    // 206 so an interrupted download resumes instead of restarting.
    reply.header('accept-ranges', 'bytes')
    reply.header('content-length', String(range === null ? size : range.end - range.start + 1))
    if (range !== null) reply.header('content-range', `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`)
    return reply
      .code(range === null ? 200 : 206)
      .send(range === null ? createReadStream(resolved) : createReadStream(resolved, { start: range.start, end: range.end }))
  })
  // GET /updates/releases.json — the update feed of the release the site
  // offers, read from that release's mirrored assets; 404 until it is there.
  app.get(UPDATE_FEED_ROUTE, async (_request, reply) => {
    const resolved = releaseVersion === null ? null : resolveDownloadFile(root, releaseVersion, 'releases.json')
    if (resolved === null) return reply.code(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: 'No update feed yet' } })
    reply.header('content-type', 'application/json; charset=utf-8')
    reply.header('cache-control', 'no-cache')
    return reply.code(200).send(createReadStream(resolved))
  })
}
