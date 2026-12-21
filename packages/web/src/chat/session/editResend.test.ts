// F2.13 遗留: edit-and-resend. Since the client SDK wraps
// POST /api/v1/sessions/:id/messages/:turnId/edit (`api.sessions.editAndResend`,
// 收尾卡 item 4), the web layer only keeps the local empty-text guard and
// delegates; these tests pin the delegation contract (request shape, error
// mapping) through a real Api with an injected transport.
import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApi } from '@infinia/v2-client'

import { editAndResend } from './editResend.js'

const OK_RESPONSE = () =>
  new Response(JSON.stringify({ id: 't_new', sessionId: 's_1', status: 'running' }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  })

function textResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function withApi(fetchImpl: typeof fetch) {
  return createApi({ fetch: fetchImpl, baseUrl: 'http://127.0.0.1:8787', token: 'tok' })
}

describe('editAndResend (web delegation)', () => {
  it('delegates to the SDK route with the edited text and parses the Turn', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(OK_RESPONSE()))
    const turn = await editAndResend(withApi(fetchImpl), 's_1', 't_3', '改成这样')
    expect(turn).toEqual({ id: 't_new', sessionId: 's_1', status: 'running' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    expect(String(url)).toBe('http://127.0.0.1:8787/api/v1/sessions/s_1/messages/t_3/edit')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body as string)).toEqual({ text: '改成这样' })
  })

  it('rejects empty text locally without a request', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(OK_RESPONSE()))
    const promise = editAndResend(withApi(fetchImpl), 's_1', 't_3', '   ')
    await expect(promise).rejects.toMatchObject({ code: 'INVALID_PARAMS' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  // R166 (specs/web, card W-G): the body widens to {text, attachments?}.
  it('forwards non-empty attachments in the body (R166)', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(OK_RESPONSE()))
    await editAndResend(withApi(fetchImpl), 's_1', 't_3', '新文本', ['a_2'])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({ text: '新文本', attachments: ['a_2'] })
  })

  it('an empty attachment list omits the key — the wire body stays exactly {text} (R166)', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(OK_RESPONSE()))
    await editAndResend(withApi(fetchImpl), 's_1', 't_3', '改成这样', [])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit]
    // Byte-identical to the pre-R166 no-attachment path: no `attachments` key.
    expect(init.body).toBe(JSON.stringify({ text: '改成这样' }))
  })

  it('maps the error envelope onto ApiError (409 SESSION_BUSY keeps its code)', async () => {
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        textResponse(
          { error: { code: 'SESSION_BUSY', message: 'session is busy' } },
          409,
        ),
      ),
    )
    const error = await editAndResend(withApi(fetchImpl), 's_1', 't_3', 'x').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).code).toBe('SESSION_BUSY')
    expect((error as ApiError).status).toBe(409)
  })

  it('reports a network failure when the transport rejects', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error('down')))
    const error = await editAndResend(withApi(fetchImpl), 's_1', 't_3', 'x').catch((e: unknown) => e)
    expect((error as ApiError).code).toBe('NETWORK_FAILED')
  })
})
