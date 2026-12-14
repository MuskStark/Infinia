import { afterEach, describe, expect, it } from 'vitest'

import { createLoopbackListener } from './loopback.js'

/**
 * Loopback listener tests (card R10.9, specs/account S-24 R18): real browser
 * requests hit the bound port. The callback query is parsed (first value of
 * duplicated parameters wins, absent fields stay undefined), the reply
 * carries the fixed header set, everything but `GET /account/callback` is a
 * 404, a second reply is a no-op, and `close()` releases the port.
 */

import type { LoopbackCallback, LoopbackHandle } from '@infinia/v2-protocol'

const openHandles: LoopbackHandle[] = []

afterEach(async () => {
  for (const handle of openHandles.splice(0).reverse()) await handle.close()
})

async function openWithHandler(onRequest: (callback: LoopbackCallback) => void): Promise<LoopbackHandle> {
  const handle = await createLoopbackListener().open()
  openHandles.push(handle)
  handle.onCallback(onRequest)
  return handle
}

describe('loopback listener', () => {
  it('binds the RFC 8252 loopback redirect shape on a random port', async () => {
    const handle = await openWithHandler(() => undefined)
    expect(handle.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/account\/callback$/)
  })

  it('parses code and state and answers with the fixed header set', async () => {
    const received: LoopbackCallback[] = []
    const handle = await openWithHandler((callback) => {
      received.push(callback)
      callback.reply(200, '<p>signed in, return to Infinia</p>')
    })
    const response = await fetch(`${handle.redirectUri}?code=ac_first&state=st_ok`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; script-src 'unsafe-inline'")
    expect(response.headers.get('connection')).toBe('close')
    expect(await response.text()).toBe('<p>signed in, return to Infinia</p>')
    expect(received).toHaveLength(1)
    expect(received[0]?.query).toEqual({ code: 'ac_first', state: 'st_ok' })
  })

  it('parses the error parameter the same way', async () => {
    const received: LoopbackCallback[] = []
    const handle = await openWithHandler((callback) => {
      received.push(callback)
      callback.reply(200, '<p>cancelled</p>')
    })
    const response = await fetch(`${handle.redirectUri}?error=access_denied&state=st_deny`)
    expect(response.status).toBe(200)
    expect(received[0]?.query).toEqual({ error: 'access_denied', state: 'st_deny' })
  })

  it('takes the first value of duplicated query parameters', async () => {
    const received: LoopbackCallback[] = []
    const handle = await openWithHandler((callback) => {
      received.push(callback)
      callback.reply(200, '<p>ok</p>')
    })
    await fetch(`${handle.redirectUri}?code=ac_1111111111111111111111111111111111111111111111a&code=ac_2&state=st_a&state=st_b`)
    expect(received[0]?.query).toEqual({
      code: 'ac_1111111111111111111111111111111111111111111111a',
      state: 'st_a',
    })
  })

  it('leaves query fields undefined when the parameter is absent', async () => {
    const received: LoopbackCallback[] = []
    const handle = await openWithHandler((callback) => {
      received.push(callback)
      callback.reply(400, '<p>state mismatch</p>')
    })
    await fetch(`${handle.redirectUri}?state=st_only`)
    expect(received[0]?.query).toEqual({ code: undefined, error: undefined, state: 'st_only' })
  })

  it('answers 404 for other paths and methods', async () => {
    const handle = await openWithHandler((callback) => callback.reply(200, '<p>should not happen</p>'))
    const wrongPath = await fetch(handle.redirectUri.replace('/account/callback', '/other'))
    expect(wrongPath.status).toBe(404)
    const wrongMethod = await fetch(handle.redirectUri, { method: 'POST' })
    expect(wrongMethod.status).toBe(404)
  })

  it('a second reply for the same request is a no-op', async () => {
    const handle = await openWithHandler((callback) => {
      callback.reply(200, '<p>first</p>')
      callback.reply(500, '<p>second</p>')
    })
    const response = await fetch(`${handle.redirectUri}?code=ac_first&state=st_ok`)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<p>first</p>')
  })

  it('a reply issued after close() began still reaches the caller (R18 补 · 三端联调)', async () => {
    // The exchange path closes the listener around its reply: the socket that
    // carries the R18 page must not be cut before the page is flushed.
    const handle = await openWithHandler((callback) => {
      setTimeout(() => callback.reply(200, '<p>late page</p>'), 30)
    })
    const pending = fetch(`${handle.redirectUri}?state=st_late`)
    await new Promise((resolve) => setTimeout(resolve, 10)) // let the request arrive
    const closing = handle.close()
    const response = await pending
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<p>late page</p>')
    await closing
    const refused = await fetch(`${handle.redirectUri}?state=st_after`)
      .then(() => false, () => true)
    expect(refused).toBe(true)
  })

  it('close() releases the port', async () => {
    const handle = await openWithHandler((callback) => callback.reply(404, '<p>gone</p>'))
    const wasReachable = await fetch(`${handle.redirectUri}?state=st_probe`, { method: 'GET' })
      .then((response) => response.status, () => 0)
    expect(wasReachable).toBe(404)
    await handle.close()
    const refused = await fetch(`${handle.redirectUri}?state=st_probe`)
      .then(() => false, () => true)
    expect(refused).toBe(true)
  })
})
