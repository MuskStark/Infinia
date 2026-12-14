import type { FastifyInstance } from 'fastify'

import { ApiError } from '../errors.js'
import { requireString } from './helpers.js'
import type { SessionRoutesDeps } from './helpers.js'

/**
 * Upload routes (S-15 route table「文件」, R28) with the request form amended
 * on 2026-12-03: instead of multipart (its parser is not installed on this
 * card and installing dependencies is out of scope), the body arrives as raw
 * bytes with `Content-Type: application/octet-stream` and the `name` and
 * `mediaType` arrive as query parameters. Size rules: empty or over the
 * 20 MiB cap → 400 INVALID_FILE.
 */

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

/**
 * Parser body limit: one MiB above the cap so oversize uploads reach the
 * INVALID_FILE mapping below instead of Fastify's 413; bodies beyond it are
 * refused by the transport before the handler (documented edge).
 */
const PARSER_BODY_LIMIT = MAX_UPLOAD_BYTES + 1024 * 1024

type UploadRouteDeps = Pick<SessionRoutesDeps, 'uploads'>

export function registerUploadRoutes(app: FastifyInstance, deps: UploadRouteDeps): void {
  registerOctetStreamParser(app)

  // POST /api/v1/uploads — 201 Attachment.
  app.post('/api/v1/uploads', async (request, reply) => {
    const query = request.query as Record<string, unknown>
    const name = requireString(query, 'name')
    const mediaType = requireString(query, 'mediaType')
    const data = asBytes(request.body)
    if (data === null || data.byteLength === 0) {
      throw new ApiError({ code: 'INVALID_FILE', message: 'upload body is empty (R28)' })
    }
    if (data.byteLength > MAX_UPLOAD_BYTES) {
      throw new ApiError({ code: 'INVALID_FILE', message: `upload exceeds the ${MAX_UPLOAD_BYTES}-byte cap (R28)` })
    }
    reply.code(201)
    return deps.uploads.save({ name, mediaType, data })
  })

  // GET /api/v1/uploads/:id — the attachment metadata (E24/E25).
  app.get('/api/v1/uploads/:id', async (request) => {
    const { id } = request.params as { id: string }
    return deps.uploads.get(id)
  })

  // DELETE /api/v1/uploads/:id — 204; message-referenced uploads conflict (R28).
  app.delete('/api/v1/uploads/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.uploads.remove(id)
    return reply.code(204).send()
  })
}

/**
 * Collects the octet-stream body into one buffer. Oversize bodies fail with
 * INVALID_FILE (R28) rather than Fastify's transport 413; the instance-level
 * `bodyLimit` stays as the backstop above the cap.
 */
function registerOctetStreamParser(app: FastifyInstance): void {
  app.addContentTypeParser('application/octet-stream', { bodyLimit: PARSER_BODY_LIMIT }, (_request, stream, done) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const fail = (error: ApiError): void => {
      if (settled) return
      settled = true
      done(error)
    }
    stream.on('data', (chunk: Buffer) => {
      if (settled) return
      total += chunk.length
      if (total > MAX_UPLOAD_BYTES) {
        fail(new ApiError({ code: 'INVALID_FILE', message: `upload exceeds the ${MAX_UPLOAD_BYTES}-byte cap (R28)` }))
        return
      }
      chunks.push(chunk)
    })
    stream.on('end', () => {
      if (settled) return
      settled = true
      done(null, Buffer.concat(chunks))
    })
    stream.on('error', (error: Error) => {
      fail(new ApiError({ code: 'INVALID_FILE', message: `upload stream failed: ${error.message}` }))
    })
  })
}

/** The parser hands over a Buffer; anything else is not an upload body. */
function asBytes(body: unknown): Uint8Array | null {
  if (Buffer.isBuffer(body)) return body
  if (body instanceof Uint8Array) return body
  return null
}
