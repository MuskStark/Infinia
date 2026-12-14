import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'

// Update bridge control channel (spec S-20「更新桥的进程间通道」〔2026-12-03 补〕):
// a loopback-only HTTP endpoint the backend child process talks to through
// `INFINIA_DESKTOP_PIPE=http://127.0.0.1:<port>/<token>`. Three routes —
// check, download (NDJSON progress stream), install — delegating to the
// desktop updater. Pure Node, no Electron; unit tests hit it with real
// requests against an ephemeral port.

/** The three updater operations the host may delegate (S-14 `UpdateBridge`). */
export interface UpdateControlHandlers {
  /** Latest version when one exists, `null` when up to date. */
  check(): Promise<string | null>
  /** Downloads the update, reporting integer progress 0–100. */
  download(onProgress: (progress: number) => void): Promise<void>
  /** Quit-and-install; the response is sent before this runs. */
  install(): Promise<void>
}

export interface UpdateControlServerOptions {
  handlers: UpdateControlHandlers
  /** Fixed token (tests); default a fresh 32-byte hex token. */
  token?: string
  /** Fixed port (tests); default an ephemeral one. */
  port?: number
  /** Bind address; `127.0.0.1` by default and never exposed otherwise. */
  host?: string
}

/** Small delay letting the install response flush before the app quits. */
export const INSTALL_DEFER_MS = 100

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status
  response.setHeader('content-type', 'application/json')
  response.end(JSON.stringify(body))
}

/** S-14 R30 install conflicts answer 409, everything else 500. */
function conflictStatus(error: unknown): number {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return code === 'UPDATE_CONFLICT' ? 409 : 500
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = ''
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8')
      if (body.length > 64 * 1024) {
        reject(new Error('request body too large'))
        request.destroy()
      }
    })
    request.on('end', () => {
      resolve(body)
    })
    request.on('error', (error: Error) => {
      reject(error)
    })
  })
}

/**
 * The loopback control server. `pipeUrl()` is the exact value handed to the
 * host through the environment; the token is part of the path so that a
 * request with the wrong token cannot be told apart from a missing route
 * (both answer 404).
 */
export class UpdateControlServer {
  private readonly handlers: UpdateControlHandlers
  private readonly token: string
  private readonly portOption: number | undefined
  private readonly host: string
  private server: Server | null = null
  private boundPort: number | null = null
  private downloadInFlight = false

  constructor(options: UpdateControlServerOptions) {
    this.handlers = options.handlers
    this.token = options.token ?? randomBytes(32).toString('hex')
    this.portOption = options.port
    this.host = options.host ?? '127.0.0.1'
  }

  /** The `INFINIA_DESKTOP_PIPE` value; only valid after `start()`. */
  get pipeUrl(): string {
    if (this.boundPort === null) throw new Error('control server is not started')
    return `http://${this.host}:${this.boundPort}/${this.token}`
  }

  get port(): number {
    if (this.boundPort === null) throw new Error('control server is not started')
    return this.boundPort
  }

  /** Whether the request path carries exactly the expected token (404 otherwise). */
  tokenMatches(pathToken: string): boolean {
    const expected = Buffer.from(this.token, 'utf8')
    const given = Buffer.from(pathToken, 'utf8')
    return given.length === expected.length && timingSafeEqual(given, expected)
  }

  async start(): Promise<void> {
    if (this.server !== null) throw new Error('control server already started')
    const server = createServer((request, response) => {
      void this.dispatch(request, response)
    })
    // Update downloads can run far longer than Node's default request timeout.
    server.requestTimeout = 0
    server.headersTimeout = 30_000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.portOption ?? 0, this.host, () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (address === null || typeof address === 'string') {
      server.close()
      throw new Error('control server did not bind a TCP port')
    }
    this.server = server
    this.boundPort = address.port
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.boundPort = null
    if (server === null) return
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve()
      })
    })
  }

  /** Routes one request; anything unexpected answers 404 without side effects. */
  private async dispatch(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://${this.host}`)
    const [token, action] = url.pathname.replace(/^\//, '').split('/', 2)
    if (request.method !== 'POST' || token === undefined || !this.tokenMatches(token)) {
      writeJson(response, 404, { message: 'not found' })
      return
    }
    try {
      if (action === 'check') {
        await readBody(request)
        const version = await this.handlers.check()
        writeJson(response, 200, { version })
        return
      }
      if (action === 'download') {
        await readBody(request)
        await this.runDownload(response)
        return
      }
      if (action === 'install') {
        await readBody(request)
        // Spec: the 202 goes out first; the quit-and-install runs deferred so
        // the host sees the acceptance before the process exits.
        writeJson(response, 202, {})
        setTimeout(() => {
          void this.handlers.install().catch(() => undefined)
        }, INSTALL_DEFER_MS)
        return
      }
      writeJson(response, 404, { message: 'not found' })
    } catch (error) {
      if (!response.headersSent) {
        const message = error instanceof Error ? error.message : String(error)
        writeJson(response, conflictStatus(error), { message })
      } else {
        response.end()
      }
    }
  }

  /** Streams NDJSON progress lines; one download at a time (409 otherwise). */
  private async runDownload(response: ServerResponse): Promise<void> {
    if (this.downloadInFlight) {
      writeJson(response, 409, { message: 'a download is already in progress' })
      return
    }
    this.downloadInFlight = true
    response.statusCode = 200
    response.setHeader('content-type', 'application/x-ndjson')
    try {
      await this.handlers.download((progress) => {
        response.write(`${JSON.stringify({ progress })}\n`)
      })
      response.end(`${JSON.stringify({ done: true })}\n`)
    } finally {
      this.downloadInFlight = false
    }
  }
}
