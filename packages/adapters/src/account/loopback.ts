import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

import type { Logger, LoopbackCallback, LoopbackHandle, LoopbackListener } from '@infinia/v2-protocol'

/**
 * Loopback OAuth callback listener (card R10.9, specs/account S-24 R18): an
 * `http.Server` bound to `127.0.0.1` on a random port that only ever answers
 * `GET /account/callback`. Every request is handed to the registered
 * handlers with a `reply` closure; the reply sends the S-24 R18 header set
 * and closes the connection, and a second `reply` for the same request is a
 * no-op. Wrong paths or methods get a bare 404.
 */

const CALLBACK_PATH = '/account/callback'

/**
 * Grace window of `close()` (specs/account R18 补 · 三端联调): a reply may be
 * in flight when the close begins (the account service closes the listener
 * around its reply), and destroying the socket up front cut the R18 page off
 * mid-response. In-flight replies get the window to flush; whatever is still
 * hanging after it is cut, so `close()` always resolves.
 */
const CLOSE_GRACE_MS = 1_000

function parseCallbackQuery(target: string): LoopbackCallback['query'] {
  const url = new URL(target, 'http://127.0.0.1')
  const query: LoopbackCallback['query'] = {}
  const code = url.searchParams.get('code')
  if (code !== null) query.code = code
  const error = url.searchParams.get('error')
  if (error !== null) query.error = error
  const state = url.searchParams.get('state')
  if (state !== null) query.state = state
  return query
}

async function openListener(logger?: Logger): Promise<LoopbackHandle> {
  const handlers: Array<(callback: LoopbackCallback) => void> = []
  const sockets = new Set<Socket>()
  let server: Server | undefined
  let closed = false

  const handleRequest = (request: IncomingMessage, response: ServerResponse): void => {
    const method = request.method ?? ''
    const target = request.url ?? ''
    const pathname = target.split('?')[0] ?? target
    if (method !== 'GET' || pathname !== CALLBACK_PATH) {
      response.writeHead(404, { Connection: 'close', 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('not found')
      return
    }
    let answered = false
    const callback: LoopbackCallback = {
      query: parseCallbackQuery(target),
      reply: (status, html) => {
        if (answered) return
        answered = true
        response.writeHead(status, {
          'Cache-Control': 'no-store',
          'Connection': 'close',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'",
          'Content-Type': 'text/html; charset=utf-8',
        })
        response.end(html)
      },
    }
    for (const handler of handlers) {
      try {
        handler(callback)
      } catch (error) {
        logger?.warn('loopback callback handler failed', { error: String(error) })
      }
    }
  }

  await new Promise<void>((resolve, reject) => {
    const created = createServer(handleRequest)
    server = created
    created.once('error', reject)
    created.on('connection', (socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })
    created.listen(0, '127.0.0.1', () => resolve())
  })
  const bound = server?.address()
  if (bound === null || typeof bound !== 'object') {
    throw new Error('loopback listener failed to bind 127.0.0.1')
  }

  const redirectUri = `http://127.0.0.1:${String(bound.port)}${CALLBACK_PATH}`
  logger?.debug('loopback listener opened', { redirectUri })

  return {
    redirectUri,
    onCallback(handler) {
      handlers.push(handler)
    },
    async close() {
      if (closed) return // idempotent: cancel after completion must not throw
      closed = true
      const target = server
      if (target === undefined) return
      logger?.debug('loopback listener closed', { redirectUri })
      await new Promise<void>((resolve) => {
        // Let an in-flight reply flush (Connection: close ends its socket as
        // soon as the response body is out), then cut whatever is still hung.
        const force = setTimeout(() => {
          for (const socket of sockets) socket.destroy()
        }, CLOSE_GRACE_MS)
        const settle = (): void => {
          clearTimeout(force)
          resolve()
        }
        try {
          target.close((error) => {
            if (error === undefined || error === null || (error as NodeJS.ErrnoException).code === 'ERR_SERVER_NOT_RUNNING') resolve()
            else settle()
          })
        } catch {
          resolve() // already closed
        }
      })
    },
  }
}

export function createLoopbackListener(logger?: Logger): LoopbackListener {
  return {
    open: () => openListener(logger),
  }
}
