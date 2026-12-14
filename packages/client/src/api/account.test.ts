import { describe, expect, it } from 'vitest'

import { createApi } from './index.js'
import { apiContext, envelopeError, jsonResponse } from './test-support.js'

// Account routes (specs/account 接口表「本地宿主」, 4 routes): every answer is
// the app's whole view of the account, one AccountState per state-machine node.

const ACCOUNT = {
  id: 'acc_0123456789ab',
  email: 'user@example.com',
  displayName: 'Phoebe',
  avatarUrl: null,
  emailVerified: true,
  isPublisher: false,
  createdAt: '2026-12-12T00:00:00.000Z',
}

const SIGNED_IN = {
  state: 'signed-in',
  account: ACCOUNT,
  authorizing: null,
  lastErrorCode: null,
}

const SIGNED_OUT = {
  state: 'signed-out',
  account: null,
  authorizing: null,
  lastErrorCode: null,
}

const AUTHORIZING = {
  state: 'authorizing',
  account: null,
  authorizing: {
    authorizeUrl: 'https://cloud.infinia.app/authorize?client_id=infinia',
    startedAt: '2026-12-12T00:00:00.000Z',
  },
  lastErrorCode: null,
}

function withApi(handler: Parameters<typeof apiContext>[0]) {
  const { ctx, requests } = apiContext(handler)
  return {
    requests,
    api: createApi({ fetch: ctx.fetchImpl, baseUrl: ctx.baseUrl, token: ctx.token }),
  }
}

describe('account api', () => {
  it('reads the account state', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, SIGNED_IN))
    const state = await api.account.get()
    expect(state).toEqual(SIGNED_IN)
    expect(requests[0]!.method).toBe('GET')
    expect(requests[0]!.url.pathname).toBe('/api/v1/account')
    expect(requests[0]!.headers.authorization).toBe('Bearer t0k3n')
  })

  it('starts a sign-in: 202 with the authorizing state', async () => {
    const { api, requests } = withApi(() => jsonResponse(202, AUTHORIZING))
    const state = await api.account.signIn()
    expect(state.state).toBe('authorizing')
    expect(state.authorizing!.authorizeUrl).toContain('/authorize')
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/account/sign-in')
    expect(requests[0]!.bodyText).toBeNull()
  })

  it('cancels a pending sign-in', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, SIGNED_OUT))
    const state = await api.account.cancelSignIn()
    expect(state).toEqual(SIGNED_OUT)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/account/sign-in/cancel')
  })

  it('signs out', async () => {
    const { api, requests } = withApi(() => jsonResponse(200, SIGNED_OUT))
    const state = await api.account.signOut()
    expect(state).toEqual(SIGNED_OUT)
    expect(requests[0]!.method).toBe('POST')
    expect(requests[0]!.url.pathname).toBe('/api/v1/account/sign-out')
  })

  it('reports ACCOUNT_CONFLICT for a second concurrent sign-in', async () => {
    const { api } = withApi(() => envelopeError(409, 'ACCOUNT_CONFLICT', 'already authorizing'))
    await expect(api.account.signIn()).rejects.toMatchObject({
      status: 409,
      code: 'ACCOUNT_CONFLICT',
    })
  })
})
