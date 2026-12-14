import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'

import type { UpdateBridge } from '@infinia/v2-agent'

import { createDesktopUpdateProxy, desktopBridgeFromEnv, parseDesktopPipe } from './desktop-update-proxy.js'

// Spec S-20「更新桥的进程间通道」E15/E16 〔2026-12-03 补〕: the proxy drives a
// real loopback HTTP server shaped exactly like the shell's control channel.

const TOKEN = 'f'.repeat(64)

interface Received {
  method: string
  url: string
  body: string
}

let server: Server | null = null
let port = 0
const received: Received[] = []

function startServer(
  respond: (request: Received, response: ServerResponse) => void,
): Promise<string> {
  const app = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8')
    })
    req.on('end', () => {
      const entry: Received = { method: req.method ?? '', url: req.url ?? '', body }
      received.push(entry)
      respond(entry, res)
    })
  })
  return new Promise((resolve) => {
    app.listen(0, '127.0.0.1', () => {
      const addr = app.address()
      port = typeof addr === 'object' && addr !== null ? addr.port : 0
      server = app
      resolve(`http://127.0.0.1:${port}/${TOKEN}`)
    })
  })
}

async function closeServer(): Promise<void> {
  const current = server
  server = null
  if (current === null) return
  await new Promise<void>((resolve) => {
    current.close(() => {
      resolve()
    })
  })
}

afterEach(() => closeServer())

function defaultResponder(request: Received, response: ServerResponse): void {
  if (request.url === `/${TOKEN}/check`) {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ version: '1.3.0' }))
    return
  }
  if (request.url === `/${TOKEN}/download`) {
    response.writeHead(200, { 'content-type': 'application/x-ndjson' })
    for (const line of [{ progress: 0 }, { progress: 50.4 }, { progress: 100 }, { done: true }]) {
      response.write(`${JSON.stringify(line)}\n`)
    }
    response.end()
    return
  }
  if (request.url === `/${TOKEN}/install`) {
    response.writeHead(202, { 'content-type': 'application/json' })
    response.end('{}')
    return
  }
  response.writeHead(404, { 'content-type': 'application/json' })
  response.end('{"message":"not found"}')
}

function bridgeFromServer(url: string): UpdateBridge {
  const bridge = desktopBridgeFromEnv({ INFINIA_DESKTOP_PIPE: url })
  if (bridge === undefined) throw new Error('bridge was not created')
  return bridge
}

describe('parseDesktopPipe', () => {
  it('accepts the shell pipe shape and refuses malformed values', () => {
    expect(parseDesktopPipe(`http://127.0.0.1:54321/${TOKEN}`)).toEqual({
      baseUrl: `http://127.0.0.1:54321/${TOKEN}`,
    })
    expect(parseDesktopPipe('not a url')).toBeNull()
    expect(parseDesktopPipe('ftp://127.0.0.1/x')).toBeNull()
    expect(parseDesktopPipe('http://127.0.0.1:54321/token/extra')).toBeNull()
    expect(parseDesktopPipe('http://127.0.0.1:54321/')).toBeNull()
    expect(parseDesktopPipe(`http://127.0.0.1:54321/${TOKEN}?x=1`)).toBeNull()
    expect(parseDesktopPipe(`http://127.0.0.1:54321/${TOKEN}#frag`)).toBeNull()
  })
})

describe('desktopBridgeFromEnv (E16)', () => {
  it('is undefined without a usable pipe variable', () => {
    expect(desktopBridgeFromEnv({})).toBeUndefined()
    expect(desktopBridgeFromEnv({ INFINIA_DESKTOP_PIPE: '' })).toBeUndefined()
    expect(desktopBridgeFromEnv({ INFINIA_DESKTOP_PIPE: 'garbage' })).toBeUndefined()
  })
})

describe('createDesktopUpdateProxy (E15)', () => {
  it('runs the full check → download → install round trip', async () => {
    const url = await startServer(defaultResponder)
    const bridge = bridgeFromServer(url)
    await expect(bridge.check()).resolves.toBe('1.3.0')
    const progress: number[] = []
    await bridge.download((value) => progress.push(value))
    expect(progress).toEqual([0, 50, 100])
    await expect(bridge.install()).resolves.toBeUndefined()
    expect(received.map((entry) => entry.method)).toEqual(['POST', 'POST', 'POST'])
    expect(received.map((entry) => entry.url)).toEqual([
      `/${TOKEN}/check`,
      `/${TOKEN}/download`,
      `/${TOKEN}/install`,
    ])
    expect(received.every((entry) => entry.body === '{}')).toBe(true)
  })

  it('maps "already up to date" to null', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ version: null }))
    })
    await expect(bridgeFromServer(url).check()).resolves.toBeNull()
  })

  it('surfaces the endpoint error message on failures', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(409, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ message: "install requires status 'ready'" }))
    })
    await expect(bridgeFromServer(url).install()).rejects.toThrow("install requires status 'ready'")
  })

  it('falls back to a generic message when the error body is not JSON', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(500, { 'content-type': 'text/plain' })
      response.end('boom')
    })
    await expect(bridgeFromServer(url).check()).rejects.toThrow('update check failed (500)')
  })

  it('ignores garbage NDJSON lines but still terminates on done', async () => {
    const url = await startServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/x-ndjson' })
      response.write('not json\n{"progress":"x"}\n{"progress":7}\n{"done":true}\n')
      response.end()
    })
    const progress: number[] = []
    await bridgeFromServer(url).download((value) => progress.push(value))
    expect(progress).toEqual([7])
  })
})
