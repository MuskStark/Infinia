import { describe, expect, it } from 'vitest'

import type { FastifyInstance } from 'fastify'

import { TOKEN, buildTestApp, call, makeDeps } from './session-test-support.js'
import { registerUploadRoutes } from './uploads.js'
import type { TestDeps } from './session-test-support.js'

/**
 * S-15 examples for uploads: E24/E25, R28 — with the request form amended on
 * 2026-12-03: raw bytes as `application/octet-stream` plus the `name` and
 * `mediaType` query parameters (multipart is left to a later card).
 */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

function appWithDeps(): TestDeps & { app: FastifyInstance } {
  const test = makeDeps()
  const app = buildTestApp((instance) => {
    registerUploadRoutes(instance, test.deps)
  })
  return { ...test, app }
}

function upload(app: FastifyInstance, url: string, payload: Buffer | string) {
  return app.inject({
    method: 'POST',
    url,
    payload,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/octet-stream' },
  })
}

describe('POST /api/v1/uploads (S-15 R28, 2026-12-03 request form)', () => {
  it('stores raw bytes with the name/mediaType query parameters and answers 201', async () => {
    const test = appWithDeps()
    const res = await upload(
      test.app,
      '/api/v1/uploads?name=notes.txt&mediaType=text/plain',
      Buffer.from('hello'),
    )
    expect(res.statusCode).toBe(201)
    expect(res.json()).toEqual({ id: 'at_1', name: 'notes.txt', sizeBytes: 5, mediaType: 'text/plain' })
    expect(test.uploads.saved[0]).toEqual({ name: 'notes.txt', mediaType: 'text/plain', byteLength: 5 })
  })

  it('rejects an empty body with 400 INVALID_FILE (R28)', async () => {
    const test = appWithDeps()
    const res = await upload(test.app, '/api/v1/uploads?name=a.txt&mediaType=text/plain', Buffer.alloc(0))
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_FILE')
  })

  it('accepts a body of exactly 20 MiB (R28 boundary)', async () => {
    const test = appWithDeps()
    const res = await upload(
      test.app,
      '/api/v1/uploads?name=big.bin&mediaType=application/octet-stream',
      Buffer.alloc(MAX_UPLOAD_BYTES),
    )
    expect(res.statusCode).toBe(201)
    expect((res.json() as { sizeBytes: number }).sizeBytes).toBe(MAX_UPLOAD_BYTES)
  })

  it('rejects a body over 20 MiB with 400 INVALID_FILE (R28)', async () => {
    const test = appWithDeps()
    const res = await upload(
      test.app,
      '/api/v1/uploads?name=big.bin&mediaType=application/octet-stream',
      Buffer.alloc(MAX_UPLOAD_BYTES + 1),
    )
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_FILE')
  })

  it('rejects missing query parameters with 400 INVALID_QUERY', async () => {
    const test = appWithDeps()
    const noName = await upload(test.app, '/api/v1/uploads?mediaType=text/plain', Buffer.from('x'))
    expect(noName.statusCode).toBe(400)
    expect(noName.json().error.code).toBe('INVALID_QUERY')
    expect(noName.json().error.details).toEqual({ path: 'name' })
    const noMediaType = await upload(test.app, '/api/v1/uploads?name=a.txt', Buffer.from('x'))
    expect(noMediaType.statusCode).toBe(400)
    expect(noMediaType.json().error.code).toBe('INVALID_QUERY')
    expect(noMediaType.json().error.details).toEqual({ path: 'mediaType' })
  })
})

describe('GET /api/v1/uploads/:id (S-15 E24/E25, R28)', () => {
  it('returns the attachment metadata (E24)', async () => {
    const test = appWithDeps()
    await test.uploads.save({ name: 'notes.txt', mediaType: 'text/plain', data: new TextEncoder().encode('hello') })
    const res = await call(test.app, 'GET', '/api/v1/uploads/at_1')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      id: 'at_1',
      name: 'notes.txt',
      sizeBytes: 5,
      mediaType: 'text/plain',
    })
  })

  it('answers 404 UPLOAD_NOT_FOUND for an unknown id (E25)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'GET', '/api/v1/uploads/at_missing')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('UPLOAD_NOT_FOUND')
  })
})

describe('DELETE /api/v1/uploads/:id (S-15 R28)', () => {
  it('removes an unreferenced upload with 204', async () => {
    const test = appWithDeps()
    await test.uploads.save({ name: 'a.txt', mediaType: 'text/plain', data: new Uint8Array([1]) })
    const res = await call(test.app, 'DELETE', '/api/v1/uploads/at_1')
    expect(res.statusCode).toBe(204)
    const after = await call(test.app, 'GET', '/api/v1/uploads/at_1')
    expect(after.statusCode).toBe(404)
  })

  it('answers 409 UPLOAD_CONFLICT when a message references the upload (R28)', async () => {
    const test = appWithDeps()
    await test.uploads.save({ name: 'a.txt', mediaType: 'text/plain', data: new Uint8Array([1]) })
    test.uploads.refer('at_1')
    const res = await call(test.app, 'DELETE', '/api/v1/uploads/at_1')
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('UPLOAD_CONFLICT')
  })

  it('answers 404 UPLOAD_NOT_FOUND for an unknown id (R28)', async () => {
    const test = appWithDeps()
    const res = await call(test.app, 'DELETE', '/api/v1/uploads/at_missing')
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('UPLOAD_NOT_FOUND')
  })
})
