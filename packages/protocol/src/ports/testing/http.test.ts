import { describe, expect, it } from 'vitest'

import { PortError } from './port-error.js'
import { FakeHttpPort } from './http.js'

describe('FakeHttpPort', () => {
  it('returns queued responses in order, defaults to 200 empty', async () => {
    const http = new FakeHttpPort()
    http.enqueue({ status: 404, headers: { 'content-type': 'text/plain' }, body: 'gone' })
    await expect(http.fetch('https://example.com/a')).resolves.toMatchObject({ status: 404 })
    await expect(http.fetch('https://example.com/b')).resolves.toEqual({
      status: 200,
      headers: {},
      body: '',
    })
    expect(http.calls.map((call) => call.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ])
  })

  it('records init, injects failures and rejects aborted requests', async () => {
    const http = new FakeHttpPort()
    const controller = new AbortController()
    http.enqueueFailure(new Error('ECONNREFUSED'))

    await expect(
      http.fetch('https://example.com/', { method: 'POST', body: '{"x":1}' }, controller.signal),
    ).rejects.toThrow('ECONNREFUSED')
    controller.abort()
    await expect(http.fetch('https://example.com/', undefined, controller.signal)).rejects.toThrow(
      'ABORTED',
    )

    expect(http.calls).toHaveLength(2)
    expect(http.calls[0]?.init?.method).toBe('POST')
    expect(http.calls[0]?.signal).toBe(controller.signal)
    // Without a queued failure or response, the default is a clean 200.
    await expect(http.fetch('https://example.com/clear')).resolves.toMatchObject({ status: 200 })
  })

  it('rejects with a PortError whose code is ABORTED when already aborted', async () => {
    const http = new FakeHttpPort()
    const controller = new AbortController()
    controller.abort()
    try {
      await http.fetch('https://example.com/', undefined, controller.signal)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(PortError)
      expect((error as PortError).code).toBe('ABORTED')
    }
  })
})
