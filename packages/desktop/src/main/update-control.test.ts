import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { INSTALL_DEFER_MS, UpdateControlServer, type UpdateControlHandlers } from './update-control.js'

// Spec S-20「更新桥的进程间通道」〔2026-12-03 补〕: real HTTP against an
// ephemeral loopback port (pure Node; no Electron).

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: Error): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

class RecordingHandlers implements UpdateControlHandlers {
  checkResult: string | null = null
  downloads: Array<(progress: number) => void> = []
  downloadDone: Deferred<void> = deferred()
  downloadError: Error | null = null
  installCalls = 0

  async check(): Promise<string | null> {
    return this.checkResult
  }

  async download(onProgress: (progress: number) => void): Promise<void> {
    this.downloads.push(onProgress)
    if (this.downloadError !== null) throw this.downloadError
    await this.downloadDone.promise
  }

  async install(): Promise<void> {
    this.installCalls += 1
  }
}

async function request(url: string, method: string): Promise<{ status: number; contentType: string; body: string }> {
  const response = await fetch(url, { method })
  const body = await response.text()
  return { status: response.status, contentType: response.headers.get('content-type') ?? '', body }
}

describe('UpdateControlServer', () => {
  let handlers: RecordingHandlers
  let server: UpdateControlServer

  beforeAll(async () => {
    handlers = new RecordingHandlers()
    server = new UpdateControlServer({ handlers, token: 'a'.repeat(64) })
    await server.start()
  })

  afterAll(async () => {
    await server.stop()
  })

  it('exposes the pipe url with the token as the path prefix', () => {
    expect(server.pipeUrl).toBe(`http://127.0.0.1:${server.port}/${'a'.repeat(64)}`)
    expect(server.port).toBeGreaterThan(0)
  })

  it('answers check with the handler version', async () => {
    handlers.checkResult = '1.3.0'
    const response = await request(`${server.pipeUrl}/check`, 'POST')
    expect(response).toEqual({ status: 200, contentType: 'application/json', body: '{"version":"1.3.0"}' })
    handlers.checkResult = null
    const upToDate = await request(`${server.pipeUrl}/check`, 'POST')
    expect(upToDate.body).toBe('{"version":null}')
  })

  it('streams NDJSON progress and terminates with done', async () => {
    const downloadPromise = request(`${server.pipeUrl}/download`, 'POST')
    // Wait for the handler to be entered, then push the ramp.
    await new Promise<void>((resolve) => {
      const tick = (): void => {
        if (handlers.downloads.length > 0) resolve()
        else setTimeout(tick, 5)
      }
      tick()
    })
    const onProgress = handlers.downloads[0]
    if (onProgress === undefined) throw new Error('download handler was not entered')
    onProgress(0)
    onProgress(42)
    handlers.downloadDone.resolve()
    const response = await downloadPromise
    expect(response.status).toBe(200)
    expect(response.contentType).toBe('application/x-ndjson')
    expect(response.body).toBe('{"progress":0}\n{"progress":42}\n{"done":true}\n')
  })

  it('answers a failing download with 500 and a message', async () => {
    handlers.downloadError = new Error('disk full')
    const response = await request(`${server.pipeUrl}/download`, 'POST')
    expect(response.status).toBe(500)
    expect(JSON.parse(response.body)).toEqual({ message: 'disk full' })
    handlers.downloadError = null
    handlers.downloadDone = deferred()
    handlers.downloads = []
  })

  it('answers install 202 first and runs the handler deferred', async () => {
    const response = await request(`${server.pipeUrl}/install`, 'POST')
    expect(response.status).toBe(202)
    expect(response.body).toBe('{}')
    expect(handlers.installCalls).toBe(0)
    await new Promise((resolve) => {
      setTimeout(resolve, INSTALL_DEFER_MS + 50)
    })
    expect(handlers.installCalls).toBe(1)
  })

  it('404s every wrong-token, wrong-method and unknown route without side effects', async () => {
    const wrongToken = `${server.pipeUrl.replace(`/${'a'.repeat(64)}`, '')}/${'b'.repeat(64)}`
    expect((await request(`${wrongToken}/check`, 'POST')).status).toBe(404)
    expect((await request(`${server.pipeUrl}/check`, 'GET')).status).toBe(404)
    expect((await request(`${server.pipeUrl}/unknown`, 'POST')).status).toBe(404)
    expect((await request(`${server.pipeUrl}`, 'POST')).status).toBe(404)
    expect(handlers.installCalls).toBe(1)
  })

  it('refuses a second concurrent download with 409', async () => {
    const first = request(`${server.pipeUrl}/download`, 'POST')
    await new Promise<void>((resolve) => {
      const tick = (): void => {
        if (handlers.downloads.length > 0) resolve()
        else setTimeout(tick, 5)
      }
      tick()
    })
    const second = await request(`${server.pipeUrl}/download`, 'POST')
    expect(second.status).toBe(409)
    handlers.downloadDone.resolve()
    await expect(first).resolves.toMatchObject({ status: 200 })
    handlers.downloads = []
    handlers.downloadDone = deferred()
  })
})
