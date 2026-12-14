import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { envelopeError, jsonResponse } from './test-support.js'

// Upload routes (R28 as amended 2026-12-03): POST carries the file's raw bytes
// with `Content-Type: application/octet-stream` and the `name`/`mediaType`
// query parameters; GET/DELETE reuse the shared plumbing, and failures map to
// the S-15 error envelope. The local recorder keeps the raw body, which the
// shared `recordingFetch` (string/FormData only) does not surface.

const ATTACHMENT = {
  id: 'at_1',
  name: '截图.png',
  sizeBytes: 2048,
  mediaType: 'image/png',
}

interface RecordedRequest {
  url: URL
  method: string
  headers: Record<string, string>
  body: BodyInit | null
}

function recordingUploadFetch(handler: (request: RecordedRequest) => Response): {
  fetch: typeof fetch
  requests: RecordedRequest[]
} {
  const requests: RecordedRequest[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const request: RecordedRequest = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers)),
      body: init?.body ?? null,
    }
    requests.push(request)
    return handler(request)
  }
  return { fetch: fetchImpl, requests }
}

function withApi(
  handler: (request: RecordedRequest) => Response,
  token: string = 't0k3n',
): { api: ReturnType<typeof createApi>; requests: RecordedRequest[] } {
  const { fetch, requests } = recordingUploadFetch(handler)
  return { requests, api: createApi({ fetch, baseUrl: 'http://127.0.0.1:8787', token }) }
}

describe('uploads api', () => {
  it('posts the raw bytes with octet-stream and the name/mediaType query parameters', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, ATTACHMENT))
    const file = new File(['png-data'], '截图.png', { type: 'image/png' })
    const attachment = await api.uploads.uploadAttachment(file)
    expect(attachment).toEqual(ATTACHMENT)
    const request = requests[0]!
    expect(request.method).toBe('POST')
    expect(request.url.pathname).toBe('/api/v1/uploads')
    expect(request.url.searchParams.get('name')).toBe('截图.png')
    expect(request.url.searchParams.get('mediaType')).toBe('image/png')
    expect(request.headers['content-type']).toBe('application/octet-stream')
    expect(request.headers['authorization']).toBe('Bearer t0k3n')
    expect(request.body).toBeInstanceOf(File)
    expect(await (request.body as File).text()).toBe('png-data')
  })

  it('falls back to octet-stream mediaType and sends no Authorization without a token', async () => {
    const { api, requests } = withApi(() => jsonResponse(201, ATTACHMENT), '')
    await api.uploads.uploadAttachment(new File(['x'], 'data.bin'))
    const request = requests[0]!
    expect(request.url.searchParams.get('name')).toBe('data.bin')
    expect(request.url.searchParams.get('mediaType')).toBe('application/octet-stream')
    expect(request.headers['authorization']).toBeUndefined()
  })

  it('deletes an upload with 204', async () => {
    const { api, requests } = withApi(() => new Response(null, { status: 204 }))
    await expect(api.uploads.deleteUpload('at_1')).resolves.toBeUndefined()
    expect(requests[0]!.method).toBe('DELETE')
    expect(requests[0]!.url.pathname).toBe('/api/v1/uploads/at_1')
  })

  it('gets an upload by id and reports UPLOAD_NOT_FOUND when unknown (E24/E25)', async () => {
    const { api, requests } = withApi((request) =>
      request.url.pathname.endsWith('/uploads/at_missing')
        ? envelopeError(404, 'UPLOAD_NOT_FOUND', 'no such attachment')
        : jsonResponse(200, ATTACHMENT),
    )
    const attachment = await api.uploads.getUpload('at_1')
    expect(attachment).toEqual(ATTACHMENT)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/uploads/at_1')
    await expect(api.uploads.getUpload('at_missing')).rejects.toMatchObject({
      status: 404,
      code: 'UPLOAD_NOT_FOUND',
    })
  })

  it('reports INVALID_FILE and UPLOAD_CONFLICT per R28', async () => {
    const { api } = withApi((request) =>
      request.method === 'DELETE'
        ? envelopeError(409, 'UPLOAD_CONFLICT', 'attachment referenced by a message')
        : envelopeError(400, 'INVALID_FILE', 'empty or over 20 MiB'),
    )
    await expect(
      api.uploads.uploadAttachment(new File([], 'empty.bin')),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_FILE' })
    await expect(api.uploads.deleteUpload('at_1')).rejects.toMatchObject({
      status: 409,
      code: 'UPLOAD_CONFLICT',
    })
  })
})
