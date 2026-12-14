/// <reference types="node" />
import type { GuardedHttpInit, GuardedHttpPort, GuardedHttpResponse } from '@infinia/v2-protocol'
import { createServer } from 'node:http'

import { describe, expect, it } from 'vitest'

import { createCloudAccountClient, type CloudEndpoint } from './cloud-client.js'

/**
 * Cloud account client tests (card R10.9, specs/account S-24「云端：应用授权」
 * table): the four calls hit the S-24 endpoints with the documented bodies,
 * successes pass the protocol schemas, and a cloud refusal surfaces the
 * envelope's `code` plus the HTTP status while any transport failure becomes
 * `CLOUD_UNREACHABLE`. The guarded transport is a stub — no network.
 */

interface RecordedRequest {
  url: string
  init: GuardedHttpInit
  signal: AbortSignal | undefined
}

function fakeTransport(
  responder: (request: RecordedRequest) => GuardedHttpResponse,
): { transport: GuardedHttpPort; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  const transport: GuardedHttpPort = {
    request: async (url, init, signal) => {
      requests.push({ url, init, signal })
      return responder({ url, init, signal })
    },
  }
  return { transport, requests }
}

function jsonResponse(status: number, payload: unknown): GuardedHttpResponse {
  return { status, headers: {}, body: new TextEncoder().encode(JSON.stringify(payload)) }
}

const endpoint: CloudEndpoint = { url: 'https://cloud.example', allowPrivate: false }

const tokenSet = {
  accessToken: `at_${'A'.repeat(43)}`,
  refreshToken: `rt_${'b'.repeat(43)}`,
  expiresIn: 1800,
  refreshExpiresIn: 2592000,
  account: {
    id: 'acc_0123456789ab',
    email: 'me@example.com',
    displayName: 'Me',
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
}

const account = tokenSet.account

async function codeOf(
  promise: Promise<unknown>,
): Promise<{ code?: string | undefined; status?: number | undefined; message?: string | undefined }> {
  const caught = await promise.then(
    () => null,
    (error: unknown) => error,
  )
  if (typeof caught !== 'object' || caught === null) throw new Error(`expected an Error, got ${String(caught)}`)
  const record = caught as Record<string, unknown>
  return {
    code: typeof record.code === 'string' ? record.code : undefined,
    status: typeof record.status === 'number' ? record.status : undefined,
    message: typeof record.message === 'string' ? record.message : undefined,
  }
}

const exchangeInput = {
  code: `ac_${'c'.repeat(43)}`,
  codeVerifier: 'v'.repeat(43),
  redirectUri: 'http://127.0.0.1:52341/account/callback',
  deviceName: 'Infinia · macOS',
}

describe('cloud account client', () => {
  it('exchanges the authorization code at the token endpoint and returns the token set', async () => {
    const { transport, requests } = fakeTransport(() => jsonResponse(200, tokenSet))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const controller = new AbortController()
    const result = await client.exchangeCode(exchangeInput, controller.signal)
    expect(result).toEqual(tokenSet)
    const call = requests[0]
    expect(call?.url).toBe('https://cloud.example/api/v1/oauth/token')
    expect(call?.init.method).toBe('POST')
    expect(call?.init.allowPrivate).toBe(false)
    expect(call?.init.timeoutMs).toBe(15000)
    expect(call?.signal).toBe(controller.signal)
    expect(call?.init.headers?.['Content-Type']).toBe('application/json')
    expect(call?.init.headers?.['Accept']).toBe('application/json')
    const body = JSON.parse(Buffer.from(call?.init.body ?? new Uint8Array()).toString('utf8')) as unknown
    expect(body).toEqual({ grantType: 'authorization_code', ...exchangeInput })
  })

  it('refreshes with the refresh_token grant at the same endpoint', async () => {
    const { transport, requests } = fakeTransport(() => jsonResponse(200, tokenSet))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const result = await client.refresh(`rt_${'b'.repeat(43)}`)
    expect(result).toEqual(tokenSet)
    const call = requests[0]
    expect(call?.url).toBe('https://cloud.example/api/v1/oauth/token')
    const body = JSON.parse(Buffer.from(call?.init.body ?? new Uint8Array()).toString('utf8')) as unknown
    expect(body).toEqual({ grantType: 'refresh_token', refreshToken: `rt_${'b'.repeat(43)}` })
  })

  it('fetches the account with the bearer token', async () => {
    const { transport, requests } = fakeTransport(() => jsonResponse(200, account))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const result = await client.account(`at_${'A'.repeat(43)}`)
    expect(result).toEqual(account)
    const call = requests[0]
    expect(call?.url).toBe('https://cloud.example/api/v1/oauth/account')
    expect(call?.init.method).toBe('GET')
    expect(call?.init.headers?.['Authorization']).toBe(`Bearer at_${'A'.repeat(43)}`)
    expect(call?.init.body).toBeUndefined()
  })

  it('revokes with a POST and accepts the 204', async () => {
    const { transport, requests } = fakeTransport(() => ({ status: 204, headers: {}, body: new Uint8Array() }))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    await expect(client.revoke(`rt_${'b'.repeat(43)}`)).resolves.toBeUndefined()
    const call = requests[0]
    expect(call?.url).toBe('https://cloud.example/api/v1/oauth/revoke')
    const body = JSON.parse(Buffer.from(call?.init.body ?? new Uint8Array()).toString('utf8')) as unknown
    expect(body).toEqual({ refreshToken: `rt_${'b'.repeat(43)}` })
  })

  it('takes allowPrivate from resolve() on every call', async () => {
    const { transport, requests } = fakeTransport(() => jsonResponse(200, account))
    const client = createCloudAccountClient(async () => ({ url: 'http://127.0.0.1:24180', allowPrivate: true }), {
      transport,
    })
    await client.account(`at_${'A'.repeat(43)}`)
    expect(requests[0]?.url).toBe('http://127.0.0.1:24180/api/v1/oauth/account')
    expect(requests[0]?.init.allowPrivate).toBe(true)
  })

  it('S-24 surfaces the envelope code and http status when the cloud refuses', async () => {
    const { transport } = fakeTransport(() =>
      jsonResponse(400, { error: { code: 'INVALID_GRANT', message: 'the code has expired or been used' } }),
    )
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const failure = await codeOf(client.exchangeCode(exchangeInput))
    expect(failure.code).toBe('INVALID_GRANT')
    expect(failure.status).toBe(400)
    expect(failure.message).toContain('the code has expired or been used')
  })

  it('maps an unparseable cloud error body to CLOUD_UNREACHABLE', async () => {
    const { transport } = fakeTransport(() => ({
      status: 502,
      headers: {},
      body: new TextEncoder().encode('bad gateway'),
    }))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const failure = await codeOf(client.account(`at_${'A'.repeat(43)}`))
    expect(failure.code).toBe('CLOUD_UNREACHABLE')
  })

  it('maps a transport failure to CLOUD_UNREACHABLE', async () => {
    const transport: GuardedHttpPort = {
      request: async () => {
        throw Object.assign(new Error('ADDRESS_REFUSED: host is loopback'), { code: 'ADDRESS_REFUSED' })
      },
    }
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const failure = await codeOf(client.refresh(`rt_${'b'.repeat(43)}`))
    expect(failure.code).toBe('CLOUD_UNREACHABLE')
  })

  it('maps a schema-invalid success body to CLOUD_UNREACHABLE', async () => {
    const { transport } = fakeTransport(() => jsonResponse(200, { accessToken: 'nope' }))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const failure = await codeOf(client.refresh(`rt_${'b'.repeat(43)}`))
    expect(failure.code).toBe('CLOUD_UNREACHABLE')
  })

  it('refuses a non-204 revoke answer with the envelope details', async () => {
    const { transport } = fakeTransport(() => jsonResponse(500, { error: { code: 'UNAUTHORIZED', message: 'no' } }))
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const failure = await codeOf(client.revoke(`rt_${'b'.repeat(43)}`))
    expect(failure.code).toBe('UNAUTHORIZED')
    expect(failure.status).toBe(500)
  })
})

describe('cloud account client over a real socket (the default guarded transport)', () => {
  it('reaches a stand-in cloud on loopback with the documented requests', async () => {
    // The stubbed transport above never runs the real one: this stands a cloud
    // up on loopback and injects nothing, so the URL, the headers, the JSON
    // bodies and the guarded transport are all the production path.
    const seen: Array<{ method: string | undefined; url: string | undefined; authorization: string | undefined; body: string }> = []
    const server = createServer((request, reply) => {
      let body = ''
      request.setEncoding('utf8')
      request.on('data', (chunk: string) => {
        body += chunk
      })
      request.on('end', () => {
        seen.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body })
        if (request.url === '/api/v1/oauth/revoke') {
          reply.statusCode = 204
          reply.end()
          return
        }
        reply.setHeader('content-type', 'application/json')
        reply.end(JSON.stringify(request.url === '/api/v1/oauth/account' ? account : tokenSet))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('the stand-in cloud did not bind a port')
      const client = createCloudAccountClient(async () => ({ url: `http://127.0.0.1:${String(address.port)}`, allowPrivate: true }))
      const accessToken = `at_${'A'.repeat(43)}`
      const refreshToken = `rt_${'b'.repeat(43)}`
      expect(await client.account(accessToken)).toEqual(account)
      expect(await client.refresh(refreshToken)).toEqual(tokenSet)
      await client.revoke(refreshToken)
      expect(seen).toEqual([
        { method: 'GET', url: '/api/v1/oauth/account', authorization: `Bearer ${accessToken}`, body: '' },
        {
          method: 'POST',
          url: '/api/v1/oauth/token',
          authorization: undefined,
          body: JSON.stringify({ grantType: 'refresh_token', refreshToken }),
        },
        { method: 'POST', url: '/api/v1/oauth/revoke', authorization: undefined, body: JSON.stringify({ refreshToken }) },
      ])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('entitlements (R22/R27 〔2026-12-13 补 · 付费预留〕)', () => {
  it('GETs /api/v1/account/entitlements with the bearer token and passes the schema', async () => {
    const { transport, requests } = fakeTransport(() =>
      jsonResponse(200, { items: [{ packageId: 'app.infinia.paid', expiresAt: null, source: 'grant' }], nextCursor: null }),
    )
    const client = createCloudAccountClient(async () => endpoint, { transport })
    const list = await client.entitlements(`at_${'A'.repeat(43)}`)
    expect(list).toEqual({ items: [{ packageId: 'app.infinia.paid', expiresAt: null, source: 'grant' }], nextCursor: null })
    expect(requests[0]?.url).toBe('https://cloud.example/api/v1/account/entitlements')
    expect(requests[0]?.init.headers?.Authorization).toBe(`Bearer at_${'A'.repeat(43)}`)
    expect(requests[0]?.init.method).toBe('GET')
  })

  it('a cloud refusal surfaces the envelope code, a transport failure CLOUD_UNREACHABLE', async () => {
    const refusing = createCloudAccountClient(async () => endpoint, {
      transport: fakeTransport(() => jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'no' } })).transport,
    })
    await expect(refusing.entitlements(`at_${'A'.repeat(43)}`)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const broken = createCloudAccountClient(async () => endpoint, {
      transport: fakeTransport(() => {
        throw new Error('boom')
      }).transport,
    })
    await expect(broken.entitlements(`at_${'A'.repeat(43)}`)).rejects.toMatchObject({ code: 'CLOUD_UNREACHABLE' })
  })
})
