import { describe, expect, it } from 'vitest'

import { LearningError, type LearningRequest } from '@infinia/v2-protocol'

import { createNodeLearningPort } from './learning-port.js'

/**
 * The node learning port (specs/happylearning S-29) driven against an
 * injected fake `fetch`: the request passes through verbatim with
 * `redirect: 'manual'`, the body decodes per the declared charset with the
 * UTF-8 → GB18030 fallback (R16), and network failures plus the timeout
 * answer PLATFORM_UNREACHABLE without ever naming the request headers.
 */

/** The GB18030 bytes of 「未达标」 — a body that is invalid UTF-8. */
const GBK_BYTES = new Uint8Array([0xce, 0xb4, 0xb4, 0xef, 0xb1, 0xea])

/** The fetch parameter types, extracted so the test needs no DOM lib names. */
type FetchInput = Parameters<typeof fetch>[0]
type FetchInit = Parameters<typeof fetch>[1]

/** One recorded call of the fake fetch. */
interface RecordedCall {
  url: string
  init: RequestInit
}

/** A fake fetch that records its call and answers with the given response. */
function fakeFetch(
  answer: Response | ((call: RecordedCall) => Promise<Response> | Response),
  options?: { fail?: Error },
): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const impl = async (input: FetchInput, init: FetchInit): Promise<Response> => {
    calls.push({ url: String(input), init: init ?? {} })
    if (options?.fail !== undefined) throw options.fail
    const current = calls[calls.length - 1] as RecordedCall
    return typeof answer === 'function' ? await answer(current) : answer
  }
  return { fetch: impl as typeof fetch, calls }
}

const REQUEST: LearningRequest = {
  method: 'POST',
  url: 'https://learning.example.com/platform/personinfo?openSchedule=1',
  headers: { Cookie: 'a=b; m0biletoken=sekrit', 'M0biletoken': 'sekrit', Accept: 'application/json' },
}

function bodyResponse(body: string | Uint8Array, contentType: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } })
}

describe('createNodeLearningPort (specs/happylearning S-29)', () => {
  it('passes method, url, headers and body through verbatim with redirect manual', async () => {
    const fake = fakeFetch(bodyResponse('{"ok":1}', 'application/json'))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    const response = await port.fetch({ ...REQUEST, body: '' })
    expect(response.status).toBe(200)
    expect(response.body).toBe('{"ok":1}')
    const call = fake.calls[0]
    expect(call?.url).toBe(REQUEST.url)
    expect(call?.init.method).toBe('POST')
    expect(call?.init.redirect).toBe('manual')
    expect(call?.init.headers).toEqual(REQUEST.headers)
    expect(call?.init.body).toBe('')
  })

  it('sends no body when the request carries none', async () => {
    const fake = fakeFetch(bodyResponse('{}', 'application/json'))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    await port.fetch({ ...REQUEST, method: 'GET', headers: { Accept: 'application/json' } })
    const call = fake.calls[0]
    expect(call?.init.method).toBe('GET')
    expect(call?.init.body).toBeUndefined()
  })

  it('returns a 302 as-is instead of following it', async () => {
    const fake = fakeFetch(
      new Response(null, { status: 302, headers: { location: 'https://sso.example.com/login?next=/x' } }),
    )
    const port = createNodeLearningPort({ fetch: fake.fetch })
    const response = await port.fetch(REQUEST)
    expect(response.status).toBe(302)
    expect(response.headers['location']).toBe('https://sso.example.com/login?next=/x')
  })

  it('lowercases the response header names', async () => {
    const fake = fakeFetch(new Response(null, { status: 200, headers: { 'Content-Type': 'application/json' } }))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    const response = await port.fetch(REQUEST)
    expect(response.headers['content-type']).toBe('application/json')
  })

  it('decodes a UTF-8 body when no charset is declared', async () => {
    const text = '{"name":"安全生产第一课"}'
    const fake = fakeFetch(bodyResponse(new TextEncoder().encode(text), 'application/json'))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    expect((await port.fetch(REQUEST)).body).toBe(text)
  })

  it('decodes a body declared as charset=gbk', async () => {
    const fake = fakeFetch(bodyResponse(GBK_BYTES, 'application/json; charset=gbk'))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    expect((await port.fetch(REQUEST)).body).toBe('未达标')
  })

  it('decodes an undeclared invalid-UTF-8 body as GB18030', async () => {
    const fake = fakeFetch(bodyResponse(GBK_BYTES, 'application/json'))
    const port = createNodeLearningPort({ fetch: fake.fetch })
    expect((await port.fetch(REQUEST)).body).toBe('未达标')
  })

  it('decodes an unknown charset label through the UTF-8 ladder', async () => {
    const text = '{"name":"ok"}'
    const fake = fakeFetch(
      bodyResponse(new TextEncoder().encode(text), 'application/json; charset=x-unknown-label'),
    )
    const port = createNodeLearningPort({ fetch: fake.fetch })
    expect((await port.fetch(REQUEST)).body).toBe(text)
  })

  it('answers PLATFORM_UNREACHABLE on a network failure without the request headers', async () => {
    const fake = fakeFetch(bodyResponse('{}', 'application/json'), { fail: new Error('getaddrinfo ENOTFOUND') })
    const port = createNodeLearningPort({ fetch: fake.fetch })
    const error = await port.fetch(REQUEST).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LearningError)
    expect((error as LearningError).code).toBe('PLATFORM_UNREACHABLE')
    expect((error as LearningError).message).not.toContain('sekrit')
    expect((error as LearningError).message).not.toContain('a=b')
  })

  it('answers PLATFORM_UNREACHABLE when the request times out', async () => {
    const impl = async (_input: FetchInput, init?: FetchInit): Promise<Response> => {
      await new Promise<void>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        setTimeout(resolve, 500)
      })
      throw new Error('not reached')
    }
    const port = createNodeLearningPort({ timeoutMs: 20, fetch: impl as typeof fetch })
    const error = await port.fetch(REQUEST).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LearningError)
    expect((error as LearningError).code).toBe('PLATFORM_UNREACHABLE')
    expect((error as LearningError).message).toContain('timed out after 20 ms')
  })

  it('lets a caller-initiated cancellation keep its own error', async () => {
    const external = new AbortController()
    const boom = new Error('caller cancelled')
    const impl = async (_input: FetchInput, init?: FetchInit): Promise<Response> => {
      await new Promise<void>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(boom))
      })
      throw new Error('not reached')
    }
    const port = createNodeLearningPort({ fetch: impl as typeof fetch })
    const pending = port.fetch(REQUEST, external.signal)
    external.abort()
    const error = await pending.catch((caught: unknown) => caught)
    expect(error).toBe(boom)
  })
})
