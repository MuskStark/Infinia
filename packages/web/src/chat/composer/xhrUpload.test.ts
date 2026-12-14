// Card F2.11 acceptance (upload plumbing): the XHR adapter reports progress
// percentages from `upload.onprogress`, resolves with the parsed Attachment
// on 201 (ending at 100%), maps the S-15 error envelope to ApiError, rejects
// non-envelope failures as INVALID_RESPONSE, and aborts through the signal —
// all against a scripted XHR, never a network.
import { describe, expect, it } from 'vitest'
import { ApiError } from '@infinia/v2-client'
import type { Attachment } from '@infinia/v2-protocol'

import { createXhrUploader } from './xhrUpload.js'

const ATTACHMENT: Attachment = { id: 'at_1', name: 'report.pdf', sizeBytes: 10, mediaType: 'application/pdf' }

class FakeXhr {
  static sent: FakeXhr[] = []
  status = 0
  responseText = ''
  readonly upload = { onprogress: null as ((event: ProgressEvent) => void) | null }
  onloadend: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  method = ''
  url = ''
  headers: Record<string, string> = {}
  body: File | null = null

  open(method: string, url: string): void {
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value
  }

  send(body: File): void {
    this.body = body
    FakeXhr.sent.push(this)
  }

  abort(): void {
    this.onabort?.()
  }

  /** Test driver: fire one upload progress event. */
  progress(loaded: number, total: number): void {
    this.upload.onprogress?.({
      lengthComputable: true,
      loaded,
      total,
    } as ProgressEvent)
  }

  /** Test driver: answer with an HTTP status and body. */
  respond(status: number, body: string): void {
    this.status = status
    this.responseText = body
    this.onloadend?.()
  }
}

function nextXhr(): FakeXhr {
  const xhr = FakeXhr.sent.at(-1)
  if (xhr === undefined) throw new Error('no XHR was sent')
  return xhr
}

function makeFile(): File {
  return new File(['hello'], 'report.pdf', { type: 'application/pdf' })
}

describe('xhrUpload adapter', () => {
  it('posts raw bytes to /api/v1/uploads with query parameters, token, octet-stream, and reports progress', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://127.0.0.1:8787/', token: 'tok', xhrFactory: () => new FakeXhr() })
    const percents: number[] = []
    const promise = uploader.upload(makeFile(), {
      onUploadProgress: (percent) => {
        percents.push(percent)
      },
    })
    const xhr = nextXhr()
    expect(xhr.method).toBe('POST')
    expect(xhr.url).toBe('http://127.0.0.1:8787/api/v1/uploads?name=report.pdf&mediaType=application%2Fpdf')
    expect(xhr.headers['Content-Type']).toBe('application/octet-stream')
    expect(xhr.headers.Authorization).toBe('Bearer tok')
    expect(xhr.body).toBeInstanceOf(File)
    expect(await xhr.body!.text()).toBe('hello')

    xhr.progress(50, 200)
    xhr.progress(200, 200)
    xhr.respond(201, JSON.stringify(ATTACHMENT))
    await expect(promise).resolves.toEqual(ATTACHMENT)
    expect(percents).toEqual([25, 100, 100])
  })

  it('sends no Authorization header without a token', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://127.0.0.1:8787', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile())
    expect(nextXhr().headers.Authorization).toBeUndefined()
    nextXhr().respond(201, JSON.stringify(ATTACHMENT))
    await promise
  })

  it('falls back to octet-stream mediaType for files without a browser type', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(new File(['x'], 'data.bin'))
    expect(nextXhr().url).toBe('http://x/api/v1/uploads?name=data.bin&mediaType=application%2Foctet-stream')
    nextXhr().respond(201, JSON.stringify(ATTACHMENT))
    await promise
  })

  it('maps the S-15 error envelope to an ApiError with the server code', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile())
    nextXhr().respond(400, JSON.stringify({ error: { code: 'INVALID_FILE', message: 'too large', details: { path: 'file' } } }))
    const error = await promise.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('INVALID_FILE')
    expect((error as ApiError).status).toBe(400)
  })

  it('rejects a non-envelope failure body as INVALID_RESPONSE', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile())
    nextXhr().respond(500, '<html>boom</html>')
    const error = await promise.catch((caught: unknown) => caught)
    expect((error as ApiError).code).toBe('INVALID_RESPONSE')
  })

  it('rejects with NETWORK_FAILED when the request never completes', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile())
    nextXhr().onerror?.()
    const error = await promise.catch((caught: unknown) => caught)
    expect((error as ApiError).code).toBe('NETWORK_FAILED')
    expect((error as ApiError).status).toBe(0)
  })

  it('rejects an invalid 201 body as INVALID_RESPONSE and never resolves', async () => {
    FakeXhr.sent = []
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile())
    nextXhr().respond(201, JSON.stringify({ id: 'at_1', name: 'x' }))
    const error = await promise.catch((caught: unknown) => caught)
    expect((error as ApiError).code).toBe('INVALID_RESPONSE')
  })

  it('aborts through the signal and rejects with an AbortError', async () => {
    FakeXhr.sent = []
    const controller = new AbortController()
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const promise = uploader.upload(makeFile(), { signal: controller.signal })
    controller.abort()
    const error = await promise.catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe('AbortError')
  })

  it('rejects immediately when the signal is already aborted', async () => {
    FakeXhr.sent = []
    const controller = new AbortController()
    controller.abort()
    const uploader = createXhrUploader({ baseUrl: 'http://x', token: '', xhrFactory: () => new FakeXhr() })
    const error = await uploader.upload(makeFile(), { signal: controller.signal }).catch((caught: unknown) => caught)
    expect(FakeXhr.sent).toHaveLength(0)
    expect((error as DOMException).name).toBe('AbortError')
  })
})
