/// <reference types="node" />

import { EventEmitter } from 'node:events'

import { describe, expect, it } from 'vitest'

import type { HttpInit } from '@infinia/v2-protocol'

import type {
  GuardedLookup,
  GuardedRequestFactory,
  GuardedRequestHandle,
  GuardedResponseStream,
  ResolvedAddress,
} from '../store/guarded-http.js'
import { MAX_REDIRECTS, createNodeHttpPort } from './http-port.js'

/**
 * Node HTTP port tests (plan R1.10, card 核心补全 item 7), rewritten for the
 * guarded transport (〔2026-12-13 补 · 代码审查〕): the port the `fetch` and
 * `search-web` tools reach the network through reuses the store's
 * private-address policy (specs/store R2) and vets EVERY redirect hop — an
 * injected request factory drives every branch, nothing touches the network.
 */

interface Seen {
  url: string
  method: string
  headers: Record<string, string>
  body: () => string | undefined
}

interface Scripted {
  status: number
  headers?: Record<string, string>
  body?: string
}

class FakeHandle extends EventEmitter implements GuardedRequestHandle {
  endedBody: Uint8Array | undefined = undefined

  end(body?: Uint8Array): void {
    this.endedBody = body
  }

  destroy(): void {}
}

/** A `GuardedResponseStream` double that emits the scripted body on the next tick. */
class FakeResponse implements GuardedResponseStream {
  readonly statusCode: number | undefined
  readonly headers: Record<string, string>
  private readonly dataListeners: Array<(chunk: Buffer) => void> = []
  private endListener: (() => void) | undefined = undefined

  constructor(step: Scripted) {
    this.statusCode = step.status
    this.headers = step.headers ?? {}
    setImmediate(() => this.flush(step.body ?? ''))
  }

  on(event: 'data', listener: (chunk: Buffer) => void): void
  on(event: 'end', listener: () => void): void
  on(event: 'error', listener: (error: Error) => void): void
  on(event: string, listener: ((chunk: Buffer) => void) | (() => void) | ((error: Error) => void)): void {
    if (event === 'data') this.dataListeners.push(listener as (chunk: Buffer) => void)
    else if (event === 'end') this.endListener = listener as () => void
  }

  destroy(): void {}

  private flush(body: string): void {
    if (body !== '') {
      for (const listener of this.dataListeners) listener(Buffer.from(body))
    }
    this.endListener?.()
  }
}

/** Answers the scripted responses in order; records every request. */
function scriptedPort(script: Scripted[], lookup: GuardedLookup = PUBLIC) {
  const seen: Seen[] = []
  const fetchImpl: GuardedRequestFactory = (url, options, onResponse) => {
    const step = script.shift()
    const handle = new FakeHandle()
    seen.push({
      url: url.toString(),
      method: options.method,
      headers: options.headers,
      body: () => (handle.endedBody === undefined ? undefined : Buffer.from(handle.endedBody).toString('utf8')),
    })
    setImmediate(() => {
      if (step === undefined) {
        handle.emit('error', new Error('boom'))
        return
      }
      onResponse(new FakeResponse(step))
    })
    return handle
  }
  return { port: createNodeHttpPort({ fetchImpl, lookup }), seen }
}

const PUBLIC: GuardedLookup = async (): Promise<ResolvedAddress[]> => [{ address: '93.184.216.34', family: 4 }]

describe('createNodeHttpPort', () => {
  it('defaults to GET and maps status, headers and body', async () => {
    const { port } = scriptedPort([{ status: 201, headers: { 'x-trace': 't1' }, body: 'hello' }])
    const response = await port.fetch('https://example.test/x')
    expect(response).toEqual({ status: 201, headers: { 'x-trace': 't1' }, body: 'hello' })
  })

  it('passes method, headers and body through', async () => {
    const { port, seen } = scriptedPort([{ status: 200, body: 'ok' }])
    const init: HttpInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }
    await port.fetch('https://example.test/x', init)
    expect(seen[0]?.method).toBe('POST')
    expect(seen[0]?.headers['content-type']).toBe('application/json')
    expect(seen[0]?.body()).toBe('{"a":1}')
  })

  it('follows redirects, re-requesting the Location target', async () => {
    const { port, seen } = scriptedPort([
      { status: 302, headers: { location: 'https://example.test/final' }, body: '' },
      { status: 200, body: 'arrived' },
    ])
    const response = await port.fetch('https://example.test/x')
    expect(response.body).toBe('arrived')
    expect(seen.map((call) => call.url)).toEqual(['https://example.test/x', 'https://example.test/final'])
  })

  it('turns a POST into a GET on a 303 and on a 301/302, keeping it on 307/308', async () => {
    const cases: Array<{ status: number; expected: string; expectedBody: string | undefined }> = [
      { status: 303, expected: 'GET', expectedBody: undefined },
      { status: 301, expected: 'GET', expectedBody: undefined },
      { status: 302, expected: 'GET', expectedBody: undefined },
      { status: 307, expected: 'POST', expectedBody: 'payload' },
      { status: 308, expected: 'POST', expectedBody: 'payload' },
    ]
    for (const item of cases) {
      const { port, seen } = scriptedPort([
        { status: item.status, headers: { location: '/next' }, body: '' },
        { status: 200, body: 'ok' },
      ])
      await port.fetch('https://example.test/x', { method: 'POST', body: 'payload' })
      expect(seen[1]?.method).toBe(item.expected)
      expect(seen[1]?.body()).toBe(item.expectedBody)
    }
  })

  it('drops authorization and cookie when a redirect leaves the origin', async () => {
    const { port, seen } = scriptedPort([
      { status: 302, headers: { location: 'https://other.test/landing' }, body: '' },
      { status: 200, body: 'ok' },
    ])
    await port.fetch('https://example.test/x', {
      headers: { authorization: 'Bearer s3cret', cookie: 'a=1', 'x-keep': 'yes' },
    })
    expect(seen[1]?.headers).toEqual({ 'x-keep': 'yes' })
  })

  it('keeps authorization on a same-origin redirect', async () => {
    const { port, seen } = scriptedPort([
      { status: 302, headers: { location: '/next' }, body: '' },
      { status: 200, body: 'ok' },
    ])
    await port.fetch('https://example.test/x', { headers: { authorization: 'Bearer s3cret' } })
    expect(seen[1]?.headers).toEqual({ authorization: 'Bearer s3cret' })
  })

  it(`stops after ${MAX_REDIRECTS} redirects with a coded error`, async () => {
    const loop: Scripted[] = Array.from({ length: MAX_REDIRECTS + 2 }, () => ({
      status: 302,
      headers: { location: '/again' },
      body: '',
    }))
    const { port, seen } = scriptedPort(loop)
    await expect(port.fetch('https://example.test/x')).rejects.toMatchObject({ code: 'REDIRECT_LIMIT' })
    // The original request plus at most MAX_REDIRECTS follow-ups.
    expect(seen).toHaveLength(MAX_REDIRECTS + 1)
  })

  it('refuses a loopback, private or reserved target before any request is sent', async () => {
    const targets = [
      'http://127.0.0.1:24058/',
      'http://[::1]/',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.10/router',
      'http://100.64.0.1/',
    ]
    for (const target of targets) {
      const { port, seen } = scriptedPort([{ status: 200, body: 'secret' }])
      await expect(port.fetch(target)).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
      expect(seen).toEqual([])
    }
  })

  it('refuses a hostname that resolves to a private address among others', async () => {
    const { port, seen } = scriptedPort(
      [{ status: 200 }],
      async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
    )
    await expect(port.fetch('https://rebind.example.test/')).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
    expect(seen).toEqual([])
  })

  it('refuses a public URL whose redirect leads back to loopback — the hop is never requested', async () => {
    // The exploit this closes: reach the host's own page (which carries the
    // bootstrap token) through a redirect from a public site.
    const { port, seen } = scriptedPort([{ status: 302, headers: { location: 'http://127.0.0.1:24058/' }, body: '' }])
    await expect(port.fetch('https://example.test/go')).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
    expect(seen.map((call) => call.url)).toEqual(['https://example.test/go'])
  })

  it('refuses non-http(s) and unparsable URLs with URL_REJECTED', async () => {
    const { port, seen } = scriptedPort([{ status: 200 }])
    for (const target of ['file:///etc/hosts', 'ftp://example.test/x', 'not a url']) {
      await expect(port.fetch(target)).rejects.toMatchObject({ code: 'URL_REJECTED' })
    }
    expect(seen).toEqual([])
  })

  it('rejects with code ABORTED when the signal is already aborted', async () => {
    const { port, seen } = scriptedPort([{ status: 200 }])
    const controller = new AbortController()
    controller.abort()
    await expect(port.fetch('https://example.test/x', undefined, controller.signal)).rejects.toMatchObject({
      code: 'ABORTED',
    })
    expect(seen).toEqual([])
  })

  it('propagates network failures as a coded rejection', async () => {
    const { port } = scriptedPort([])
    await expect(port.fetch('https://example.test/x')).rejects.toMatchObject({ code: 'NETWORK_FAILED' })
  })

  it('refuses methods other than GET, HEAD and POST', async () => {
    const { port, seen } = scriptedPort([{ status: 200 }])
    await expect(port.fetch('https://example.test/x', { method: 'DELETE' })).rejects.toMatchObject({
      code: 'HTTP_METHOD_UNSUPPORTED',
    })
    expect(seen).toEqual([])
  })
})
