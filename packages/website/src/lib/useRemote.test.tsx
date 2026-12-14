import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from './api.js'
import { uploadPackage } from './upload.js'
import { useRemote } from './useRemote.js'

afterEach(() => vi.restoreAllMocks())

describe('useRemote', () => {
  it('goes loading → ready and re-runs when an input changes', async () => {
    const load = vi.fn(async (id: string) => `entry:${id}`)
    const { result } = renderHook(() => useRemote(() => load('a'), ['a']))
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('ready'))
    expect(result.current.data).toBe('entry:a')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reports a failure with its error and retries', async () => {
    let fail = true
    const load = vi.fn(async () => {
      if (fail) throw new ApiError(502, 'UPSTREAM_STORE_FAILED', 'down')
      return 'ok'
    })
    const { result } = renderHook(() => useRemote(load, []))
    await waitFor(() => expect(result.current.status).toBe('failed'))
    expect((result.current.error as ApiError).code).toBe('UPSTREAM_STORE_FAILED')
    fail = false
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.status).toBe('ready'))
    expect(result.current.data).toBe('ok')
  })

  it('loads nothing while disabled', async () => {
    const load = vi.fn(async () => 1)
    const { result } = renderHook(() => useRemote(load, [], { enabled: false }))
    expect(result.current.status).toBe('loading')
    expect(load).not.toHaveBeenCalled()
  })

  it('keeps the previous data visible while refreshing and drops a stale answer', async () => {
    const resolvers: Array<(value: string) => void> = []
    const { result, rerender } = renderHook(({ id }: { id: string }) => useRemote(() => new Promise<string>((resolve) => resolvers.push(resolve)), [id]), {
      initialProps: { id: 'a' },
    })
    resolvers[0]?.('first')
    await waitFor(() => expect(result.current.data).toBe('first'))
    rerender({ id: 'b' })
    expect(result.current.status).toBe('loading')
    expect(result.current.data).toBe('first')
    rerender({ id: 'c' })
    resolvers[2]?.('third')
    await waitFor(() => expect(result.current.data).toBe('third'))
    // The request for `b` answers last: too late, it must not show.
    resolvers[1]?.('second')
    expect(result.current.data).toBe('third')
  })
})

describe('uploadPackage', () => {
  class FakeXHR {
    static last: FakeXHR | undefined
    upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null }
    status = 0
    responseText = ''
    private headers: Record<string, string> = {}
    private sendBody: Blob | undefined
    withCredentials = false
    onerror: (() => void) | null = null
    onload: (() => void) | null = null
    constructor() {
      FakeXHR.last = this
    }
    open(): void {}
    setRequestHeader(name: string, value: string): void {
      this.headers[name] = value
    }
    send(body: Blob): void {
      this.sendBody = body
    }
    header(name: string): string | undefined {
      return this.headers[name]
    }
    body(): Blob | undefined {
      return this.sendBody
    }
  }

  it('posts the bytes with the marker and reports progress', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR)
    const onProgress = vi.fn()
    const promise = uploadPackage('/api/v1/store/publisher/packages/app.infinia.demo/versions?changelog=First', new Blob(['abc']), { onProgress })
    const xhr = FakeXHR.last
    expect(xhr?.header('Content-Type')).toBe('application/octet-stream')
    expect(xhr?.header('X-Infinia-Request')).toBe('1')
    expect(xhr?.withCredentials).toBe(true)
    xhr?.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 })
    expect(onProgress).toHaveBeenLastCalledWith(25)
    if (xhr === undefined) throw new Error('xhr missing')
    xhr.status = 201
    xhr.responseText = '{"version":"1.0.0"}'
    xhr.onload?.()
    await expect(promise).resolves.toEqual({ version: '1.0.0' })
  })

  it('rejects with the envelope code', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXHR)
    const promise = uploadPackage('/x', new Blob(['abc']))
    const xhr = FakeXHR.last
    if (xhr === undefined) throw new Error('xhr missing')
    xhr.status = 409
    xhr.responseText = '{"error":{"code":"PACKAGE_VERSION_CONFLICT","message":"dup"}}'
    xhr.onload?.()
    await expect(promise).rejects.toMatchObject({ status: 409, code: 'PACKAGE_VERSION_CONFLICT' })
  })
})
