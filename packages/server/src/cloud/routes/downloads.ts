/// <reference types="node" />

import { createReadStream, lstatSync } from 'node:fs'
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

/** Registers the downloads route on the host (the composition root's root). */
export function registerDownloadsRoutes(app: FastifyInstance, root: string): void {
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
    return reply.code(200).send(createReadStream(resolved))
  })
}
