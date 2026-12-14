import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError, api, errorFieldOf, REQUEST_MARKER } from './api.js'

afterEach(() => vi.unstubAllGlobals())

function stubFetch(status: number, body: string | null): ReturnType<typeof vi.fn> {
  // A fresh Response per call: a Response body can be read only once.
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(body, { status })))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('api client (S-25 R26)', () => {
  it('sends JSON and the request marker only on writes', async () => {
    const fetchMock = stubFetch(200, '{"ok":true}')
    await api.get('/api/v1/site/config')
    await api.post('/api/v1/auth/sign-in', { email: 'a@b.co' })
    const get = fetchMock.mock.calls[0]?.[1] as RequestInit
    const post = fetchMock.mock.calls[1]?.[1] as RequestInit
    expect(get.credentials).toBe('same-origin')
    expect((get.headers as Record<string, string>)[REQUEST_MARKER]).toBeUndefined()
    expect(post.method).toBe('POST')
    expect((post.headers as Record<string, string>)[REQUEST_MARKER]).toBe('1')
    expect((post.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(post.body).toBe('{"email":"a@b.co"}')
  })

  it('answers 204 with null', async () => {
    stubFetch(204, null)
    expect(await api.delete('/api/v1/account/devices/ses_1')).toBeNull()
  })

  it('turns an error envelope into an ApiError with the code', async () => {
    stubFetch(400, '{"error":{"code":"INVALID_CREDENTIALS","message":"wrong password"}}')
    await expect(api.post('/api/v1/auth/sign-in')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_CREDENTIALS',
      message: 'wrong password',
    })
  })

  it('keeps the envelope details so a form can put the line under its field (S-25 E8)', async () => {
    stubFetch(400, '{"error":{"code":"INVALID_BODY","message":"body/email must match","details":{"path":"email"}}}')
    const failure = await api.post('/api/v1/auth/sign-in').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ApiError)
    expect((failure as ApiError).details).toEqual({ path: 'email' })
    expect(errorFieldOf(failure)).toBe('email')
    // An answer without details, or one whose details name no field, names none.
    stubFetch(401, '{"error":{"code":"UNAUTHORIZED","message":"sign in"}}')
    expect(errorFieldOf(await api.post('/api/v1/account/publisher').catch((error: unknown) => error))).toBeNull()
    expect(errorFieldOf(new TypeError('offline'))).toBeNull()
    expect(errorFieldOf(new ApiError(400, 'INVALID_BODY', 'x', { path: 42 }))).toBeNull()
  })

  it('names an envelope-less failure by its status and a transport failure as NETWORK', async () => {
    stubFetch(502, '<html>bad gateway</html>')
    await expect(api.get('/api/v1/store/packages')).rejects.toBeInstanceOf(ApiError)
    await expect(api.get('/api/v1/store/packages')).rejects.toMatchObject({ status: 502, code: 'HTTP_502' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await expect(api.get('/api/v1/site/config')).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
  })
})
