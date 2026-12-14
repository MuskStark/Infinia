/// <reference types="node" />

import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http'
import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it } from 'vitest'

import { createGuardedHttp, pinnedLookup } from './guarded-http.js'
import type {
  GuardedRequestFactory,
  GuardedRequestHandle,
  GuardedRequestOptions,
  GuardedResponseStream,
} from './guarded-http.js'

/**
 * Guarded HTTP transport tests (card R10.9, specs/store S-12 R2/R3, E6): the
 * private-address policy must refuse before any request is sent (proven
 * against a real loopback listener), vetted addresses must be the ones the
 * connection is pinned to, redirects stay unfollowed, and the deadline,
 * abort, body-limit and network-failure mappings hold. Requests against the
 * injected factory never touch the network.
 */

interface FactoryCall {
  url: URL
  method: string
  headers: Record<string, string>
  lookup: GuardedRequestOptions['lookup']
  handle: GuardedRequestHandle
}

class FakeRequest extends EventEmitter implements GuardedRequestHandle {
  endBody: Uint8Array | undefined = undefined

  end(body?: Uint8Array): void {
    this.endBody = body
  }

  destroy(): void {
    this.emit('error', new Error('fake request destroyed'))
  }
}

class FakeResponse extends EventEmitter implements GuardedResponseStream {
  destroyed = false

  constructor(
    readonly statusCode: number,
    readonly headers: IncomingHttpHeaders,
    private readonly chunks: Buffer[],
  ) {
    super()
  }

  destroy(): void {
    this.destroyed = true
  }

  /** Streams the scripted body on the next tick, like a real socket would. */
  start(): void {
    queueMicrotask(() => {
      for (const chunk of this.chunks) this.emit('data', chunk)
      this.emit('end')
    })
  }
}

interface ScriptedResponse {
  status: number
  headers?: Record<string, string>
  body?: Buffer
  chunks?: Buffer[]
}

function scriptedFactory(script: ScriptedResponse | 'hang'): {
  factory: GuardedRequestFactory
  calls: FactoryCall[]
} {
  const calls: FactoryCall[] = []
  const factory: GuardedRequestFactory = (url, options, onResponse) => {
    const handle = new FakeRequest()
    calls.push({ url, method: options.method, headers: options.headers, lookup: options.lookup, handle })
    if (script === 'hang') return handle
    const chunks = script.chunks ?? [script.body ?? Buffer.alloc(0)]
    const response = new FakeResponse(script.status, script.headers ?? {}, chunks)
    onResponse(response)
    response.start()
    return handle
  }
  return { factory, calls }
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as Record<string, unknown>).code
  return typeof code === 'string' ? code : undefined
}

const servers: Server[] = []

function listenOnLoopback(server: Server): Promise<number> {
  servers.push(server)
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('listener has no port'))
        return
      }
      resolve(address.port)
    })
  })
}

afterEach(async () => {
  for (const server of servers.splice(0).reverse()) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }
})

describe('guarded http', () => {
  it('E6 refuses a hostname that resolves to a loopback address', async () => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      fetchImpl: factory,
    })
    await expect(
      guard.request('http://localhost:24180/api/v1/store/catalog', { allowPrivate: false, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
    expect(calls).toHaveLength(0)
  })

  it.each([
    ['IPv4 loopback', 'http://127.0.0.1:24180/x'],
    ['10/8 private', 'http://10.0.0.8/x'],
    ['172.16/12 private', 'http://172.16.0.9/x'],
    ['172.31/12 private upper bound', 'http://172.31.255.254/x'],
    ['192.168/16 private', 'http://192.168.1.4/x'],
    ['IPv4 link-local', 'http://169.254.10.10/x'],
    ['unspecified 0.0.0.0', 'http://0.0.0.0/x'],
    ['IPv6 loopback', 'http://[::1]:24180/x'],
    ['unique-local fd00::/7', 'http://[fd00::1]/x'],
    ['IPv4-mapped loopback', 'http://[::ffff:127.0.0.1]/x'],
  ])('E6 refuses %s without consulting the resolver or sending anything', async (_name, url) => {
    const explodingLookup = async (): Promise<{ address: string; family: number }[]> => {
      throw new Error('lookup must not run for an IP literal')
    }
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({ lookup: explodingLookup, fetchImpl: factory })
    await expect(guard.request(url, { allowPrivate: false, timeoutMs: 1000 })).rejects.toMatchObject({
      code: 'ADDRESS_REFUSED',
    })
    expect(calls).toHaveLength(0)
  })

  it('E6 refuses a hostname resolving to public + private addresses and a real listener gets nothing', async () => {
    const server = createServer(() => {
      throw new Error('the refused request reached the listener')
    })
    const port = await listenOnLoopback(server)
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({
      lookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
      fetchImpl: factory,
    })
    await expect(
      guard.request(`http://127.0.0.1:${port}/x`, { allowPrivate: false, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
    expect(calls).toHaveLength(0)
  })

  it('E6 refuses a hostname that resolves only to an IPv4-mapped loopback address', async () => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({
      lookup: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
      fetchImpl: factory,
    })
    await expect(
      guard.request('http://catalog.example/x', { allowPrivate: false, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' })
    expect(calls).toHaveLength(0)
  })

  it('allows a public host, pins the vetted address into the connection lookup', async () => {
    let pinnedAddress: string | undefined
    let pinnedFamily: number | undefined
    const calls: FactoryCall[] = []
    const factory: GuardedRequestFactory = (url, options, onResponse) => {
      calls.push({ url, method: options.method, headers: options.headers, lookup: options.lookup, handle: new FakeRequest() })
      options.lookup?.('anything.test', {}, (error, address, family) => {
        if (error === null && typeof address === 'string') pinnedAddress = address
        pinnedFamily = family
      })
      const response = new FakeResponse(
        200,
        { 'Content-Type': 'text/plain', 'Set-Cookie': ['a=1', 'b=2'] },
        [Buffer.from('ok')],
      )
      onResponse(response)
      response.start()
      return new FakeRequest()
    }
    const guard = createGuardedHttp({
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: factory,
    })
    const response = await guard.request('http://catalog.example/api/v1/store/catalog', {
      allowPrivate: false,
      timeoutMs: 1000,
    })
    expect(pinnedAddress).toBe('93.184.216.34')
    expect(pinnedFamily).toBe(4)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url.toString()).toBe('http://catalog.example/api/v1/store/catalog')
    expect(response.status).toBe(200)
    expect(Buffer.from(response.body).toString('utf8')).toBe('ok')
    expect(response.headers['content-type']).toBe('text/plain')
    expect(response.headers['set-cookie']).toBe('a=1, b=2')
  })

  it('E6 allows a real listener on 127.0.0.1 when allowPrivate is true', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('local answer')
    })
    const port = await listenOnLoopback(server)
    const guard = createGuardedHttp()
    const response = await guard.request(`http://127.0.0.1:${port}/x`, { allowPrivate: true, timeoutMs: 5000 })
    expect(response.status).toBe(200)
    expect(Buffer.from(response.body).toString('utf8')).toBe('local answer')
  })

  it("the pinned lookup answers in the shape Node's http client asks for (a real socket, loopback only)", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end('pinned answer')
    })
    const port = await listenOnLoopback(server)
    // Node asks for `{ all: true }` and wants an array of addresses. The injected
    // factory never runs this code, so a bare `(address, family)` answer passed
    // every injected test and still failed every real request under the default
    // policy with ERR_INVALID_IP_ADDRESS.
    const outcome = await new Promise<{ status?: number | undefined; remote: string | undefined; body: string }>((resolve, reject) => {
      const request = httpRequest(
        { host: 'store.example', port, path: '/', lookup: pinnedLookup({ address: '127.0.0.1', family: 4 }) },
        (response) => {
          const remote = response.socket?.remoteAddress
          let body = ''
          response.setEncoding('utf8')
          response.on('data', (chunk: string) => {
            body += chunk
          })
          response.on('end', () => resolve({ status: response.statusCode, remote, body }))
        },
      )
      request.on('error', reject)
      request.end()
    })
    expect(outcome).toEqual({ status: 200, remote: '127.0.0.1', body: 'pinned answer' })
  })

  it('returns a 3xx as-is without following it', async () => {
    const { factory, calls } = scriptedFactory({
      status: 302,
      headers: { location: 'http://elsewhere.example/x' },
      body: Buffer.alloc(0),
    })
    const guard = createGuardedHttp({ lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl: factory })
    const response = await guard.request('http://catalog.example/redirect', {
      allowPrivate: false,
      timeoutMs: 1000,
    })
    expect(response.status).toBe(302)
    expect(response.headers['location']).toBe('http://elsewhere.example/x')
    expect(calls).toHaveLength(1)
  })

  it('rejects with UPSTREAM_TIMEOUT when the deadline passes', async () => {
    const { factory } = scriptedFactory('hang')
    const guard = createGuardedHttp({ fetchImpl: factory })
    await expect(
      guard.request('http://93.184.216.34/x', { allowPrivate: false, timeoutMs: 30 }),
    ).rejects.toMatchObject({ code: 'UPSTREAM_TIMEOUT' })
  })

  it('rejects with ABORTED when the signal fires mid-request', async () => {
    const { factory } = scriptedFactory('hang')
    const guard = createGuardedHttp({ fetchImpl: factory })
    const controller = new AbortController()
    const pending = guard.request('http://93.184.216.34/x', { allowPrivate: false, timeoutMs: 5000 }, controller.signal)
    setTimeout(() => controller.abort(), 5)
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
  })

  it('rejects with ABORTED when the signal is already aborted', async () => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({ fetchImpl: factory })
    await expect(
      guard.request('http://93.184.216.34/x', { allowPrivate: false, timeoutMs: 1000 }, AbortSignal.abort()),
    ).rejects.toMatchObject({ code: 'ABORTED' })
    expect(calls).toHaveLength(0)
  })

  it('rejects with NETWORK_FAILED when the dns lookup fails', async () => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({
      lookup: async () => {
        throw new Error('getaddrinfo ENOTFOUND catalog.example')
      },
      fetchImpl: factory,
    })
    await expect(
      guard.request('http://catalog.example/x', { allowPrivate: false, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ code: 'NETWORK_FAILED' })
    expect(calls).toHaveLength(0)
  })

  it('rejects with NETWORK_FAILED when the connection is refused', async () => {
    const server = createServer()
    const port = await listenOnLoopback(server)
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
    const guard = createGuardedHttp()
    await expect(
      guard.request(`http://127.0.0.1:${port}/x`, { allowPrivate: true, timeoutMs: 5000 }),
    ).rejects.toMatchObject({ code: 'NETWORK_FAILED' })
  })

  it('rejects with NETWORK_FAILED when the body exceeds 24 MiB', async () => {
    const chunk = Buffer.alloc(1024 * 1024, 0x61)
    const chunks: Buffer[] = []
    for (let i = 0; i < 25; i += 1) chunks.push(chunk)
    chunks.push(Buffer.alloc(1, 0x62))
    const { factory } = scriptedFactory({ status: 200, chunks })
    const guard = createGuardedHttp({ fetchImpl: factory })
    const error = await guard
      .request('http://93.184.216.34/big', { allowPrivate: false, timeoutMs: 5000 })
      .then(() => null, (caught: unknown) => caught)
    expect(errorCode(error)).toBe('NETWORK_FAILED')
    expect(error instanceof Error ? error.message : '').toContain('response body exceeds the limit')
  })

  it.each([
    ['ftp url', 'ftp://catalog.example/x'],
    ['not a url', 'not-a-url'],
  ])('rejects %s with URL_REJECTED', async (_name, url) => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.from('sent') })
    const guard = createGuardedHttp({ fetchImpl: factory })
    await expect(guard.request(url, { allowPrivate: false, timeoutMs: 1000 })).rejects.toMatchObject({
      code: 'URL_REJECTED',
    })
    expect(calls).toHaveLength(0)
  })

  it('forwards the method, headers and body to the request factory', async () => {
    const { factory, calls } = scriptedFactory({ status: 200, body: Buffer.alloc(0) })
    const guard = createGuardedHttp({ fetchImpl: factory })
    await guard.request('http://93.184.216.34/api', {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new TextEncoder().encode('{"a":1}'),
      allowPrivate: false,
      timeoutMs: 1000,
    })
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.headers['Accept']).toBe('application/json')
    const first = calls[0]
    const sent = first !== undefined && first.handle instanceof FakeRequest ? first.handle.endBody : undefined
    expect(Buffer.from(sent ?? new Uint8Array()).toString('utf8')).toBe('{"a":1}')
  })
})
