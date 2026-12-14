import { describe, expect, it } from 'vitest'

import { createWebDavTransport, type WebDavTransportOptions } from './webdav.js'

/**
 * WebDAV transport tests (specs/settings R41; specs/web R92 修订): every test
 * drives the transport through an injected recording fetch — no test touches
 * the network. Asserted: the request shapes (method, URL, basic auth from the
 * config + stored secret), the success statuses, and the failure mapping.
 */

interface RecordedCall {
  method: string
  url: string
  authorization: string | null
  depth: string | null
  body: Uint8Array | null
}

function fakeFetch(responder: (call: RecordedCall) => { status: number; statusText?: string; body?: Uint8Array }): {
  calls: RecordedCall[]
  fetchImpl: typeof fetch
} {
  const calls: RecordedCall[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: RecordedCall = {
      method: init?.method ?? 'GET',
      url: String(input),
      authorization: (init?.headers as Record<string, string>)?.['Authorization'] ?? null,
      depth: (init?.headers as Record<string, string>)?.['Depth'] ?? null,
      body: init?.body instanceof Uint8Array ? init.body : null,
    }
    calls.push(call)
    const answer = responder(call)
    return new Response(answer.body ?? undefined, { status: answer.status, statusText: answer.statusText ?? '' })
  }
  return { calls, fetchImpl }
}

const CONFIG = { base: 'https://dav.example.com/dav/', username: 'me@example.com', directory: '/infinia/' }

describe('createWebDavTransport (specs/settings R41)', () => {
  it('probe sends PROPFIND Depth 0 with basic auth over the collection URL', async () => {
    const { calls, fetchImpl } = fakeFetch(() => ({ status: 207 }))
    const transport = createWebDavTransport({ fetchImpl } satisfies WebDavTransportOptions)
    await transport.probe(CONFIG, 'app-password')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      method: 'PROPFIND',
      url: 'https://dav.example.com/dav/infinia',
      depth: '0',
    })
    // Basic auth of username:secret, base64 (RFC 7617).
    expect(calls[0]!.authorization).toBe(`Basic ${btoa('me@example.com:app-password')}`)
  })

  it('a missing collection is created once (MKCOL) and re-probed', async () => {
    let firstProbe = true
    const { calls, fetchImpl } = fakeFetch((call) => {
      if (call.method === 'PROPFIND') {
        if (firstProbe) {
          firstProbe = false
          return { status: 404, statusText: 'Not Found' }
        }
        return { status: 207 }
      }
      return { status: 201 }
    })
    const transport = createWebDavTransport({ fetchImpl })
    await transport.probe(CONFIG, 'pw')
    expect(calls.map((call) => call.method)).toEqual(['PROPFIND', 'MKCOL', 'PROPFIND'])
  })

  it('putFile uploads the bytes with the fixed name inside the directory', async () => {
    const { calls, fetchImpl } = fakeFetch(() => ({ status: 201 }))
    const transport = createWebDavTransport({ fetchImpl })
    const bytes = new TextEncoder().encode('archive-bytes')
    await transport.putFile(CONFIG, 'pw', 'infinia-backup.zip', bytes)
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      url: 'https://dav.example.com/dav/infinia/infinia-backup.zip',
    })
    expect(Buffer.from(calls[0]!.body ?? new Uint8Array()).toString()).toBe('archive-bytes')
  })

  it('getFile returns the bytes of a 200 answer', async () => {
    const { fetchImpl } = fakeFetch(() => ({ status: 200, body: new TextEncoder().encode('hello') }))
    const transport = createWebDavTransport({ fetchImpl })
    const bytes = await transport.getFile(CONFIG, 'pw', 'infinia-backup.zip')
    expect(Buffer.from(bytes).toString()).toBe('hello')
  })

  it('failed uploads/downloads reject with the status in the message', async () => {
    const { fetchImpl } = fakeFetch((call) => (call.method === 'PUT' ? { status: 507, statusText: 'Insufficient Storage' } : { status: 404, statusText: 'Not Found' }))
    const transport = createWebDavTransport({ fetchImpl })
    await expect(transport.putFile(CONFIG, 'pw', 'f', new Uint8Array([1]))).rejects.toThrowError(/507/)
    await expect(transport.getFile(CONFIG, 'pw', 'missing.zip')).rejects.toThrowError(/404/)
  })

  it('an auth failure propagates as a plain error (the service maps the code)', async () => {
    const { fetchImpl } = fakeFetch(() => ({ status: 401, statusText: 'Unauthorized' }))
    const transport = createWebDavTransport({ fetchImpl })
    await expect(transport.probe(CONFIG, 'wrong-password')).rejects.toThrowError(/401/)
  })
})
