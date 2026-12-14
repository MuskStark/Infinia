import { describe, expect, it, vi } from 'vitest'

import {
  AccountService,
  FakeCloudAccountClient,
  FakeCredentialStore,
  FakeLoopbackListener,
} from '@infinia/v2-agent'
import type { AccountServiceOptions } from '@infinia/v2-agent'
import type { Account, ByteSource, CredentialBlob, Event, TokenSet } from '@infinia/v2-protocol'
import { FakeClock, FakeLogger } from '@infinia/v2-protocol'
import type { FastifyInstance } from 'fastify'

import { createApp } from '../app.js'

/**
 * S-24 route contract for the local account (specs/account 接口表「本地宿主」,
 * card R10.17): the real `AccountService` behind `createApp`'s bearer auth
 * over the fakes of the agent package. E15 walks the three states through the
 * routes and asserts the authorize-URL composition plus R17's no-token rule,
 * E16 the cancel/timeout exits, E17 the 409, E18 the authorize-page denial,
 * E19 sign-out with a restart — plus 401 without a bearer token and the 422
 * of an unconfigured cloud origin.
 */

const TOKEN = 'test-token'
const CLOUD_URL = 'https://cloud.example.test'

function account(): Account {
  return {
    id: 'acc_0123456789ab',
    email: 'me@example.com',
    displayName: 'Me',
    avatarUrl: null,
    emailVerified: true,
    isPublisher: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

function tokenSet(): TokenSet {
  return {
    accessToken: `at_${'a'.repeat(43)}`,
    refreshToken: `rt_${'b'.repeat(43)}`,
    expiresIn: 1800,
    refreshExpiresIn: 2592000,
    account: account(),
  }
}

function credentialBlob(tokens: TokenSet = tokenSet()): CredentialBlob {
  return {
    version: 1,
    cloudUrl: CLOUD_URL,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    account: tokens.account,
  }
}

/** Deterministic ByteSource (the agent harness's formula; no token-prefix collisions). */
const random: ByteSource = {
  bytes(count: number): Uint8Array {
    const out = new Uint8Array(count)
    for (let i = 0; i < count; i += 1) out[i] = (i * 13 + 5) % 256
    return out
  },
}

interface Harness {
  app: FastifyInstance
  service: AccountService
  client: FakeCloudAccountClient
  credentials: FakeCredentialStore
  loopback: FakeLoopbackListener
  clock: FakeClock
  logger: FakeLogger
  frames: Event[]
}

async function harness(options: { cloudUrl?: string; seed?: CredentialBlob | null } = {}): Promise<Harness> {
  const client = new FakeCloudAccountClient(tokenSet())
  const credentials = new FakeCredentialStore(options.seed ?? null)
  const loopback = new FakeLoopbackListener()
  const clock = new FakeClock(1_000_000)
  const logger = new FakeLogger()
  const frames: Event[] = []
  const serviceOptions: AccountServiceOptions = {
    cloud: async () => ({ url: options.cloudUrl ?? CLOUD_URL, allowPrivate: true }),
    client,
    credentials,
    loopback,
    random,
    clock,
    logger,
    deviceName: 'Infinia · macOS',
    publish: (event) => frames.push(event),
  }
  const service = new AccountService(serviceOptions)
  await service.init()
  await service.reconcile() // flush the reconciliation init() may have started
  const app = createApp({
    token: TOKEN,
    replay: async () => [],
    subscribe: () => () => {},
    account: { account: service },
  })
  return { app, service, client, credentials, loopback, clock, logger, frames }
}

/** Bearer-authenticated inject. */
async function call(
  app: FastifyInstance,
  method: 'GET' | 'POST',
  url: string,
  payload?: Record<string, unknown>,
): Promise<{ statusCode: number; body: string; json: () => unknown }> {
  const res = await app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${TOKEN}` },
    ...(payload === undefined ? {} : { payload }),
  })
  return { statusCode: res.statusCode, body: res.body, json: () => res.json() }
}

/** The most recently opened loopback handle. */
function lastHandle(h: Harness) {
  const handle = h.loopback.handles[h.loopback.handles.length - 1]
  if (handle === undefined) throw new Error('no loopback handle open')
  return handle
}

/** Drives sign-in up to `authorizing` through the route and returns the PKCE state. */
async function signInToAuthorizing(h: Harness): Promise<string> {
  const res = await call(h.app, 'POST', '/api/v1/account/sign-in')
  expect(res.statusCode).toBe(202)
  const body = res.json() as { state: string; authorizing: { authorizeUrl: string } | null }
  const authorizeUrl = body.authorizing?.authorizeUrl
  if (authorizeUrl === undefined) throw new Error('authorizing state carries no authorizeUrl')
  const state = new URL(authorizeUrl).searchParams.get('state')
  if (state === null) throw new Error('authorizeUrl carries no state')
  return state
}

/** Fires the matching `code` callback and flushes the background reconciliation. */
async function completeSignIn(h: Harness, state: string): Promise<void> {
  const handle = lastHandle(h)
  handle.emit({ code: `ac_${'c'.repeat(43)}`, state })
  await vi.waitFor(() => expect(handle.replies).toHaveLength(1))
  await h.service.reconcile()
}

describe('local account routes (S-24 本地宿主)', () => {
  it('E15 walks signed-out → authorizing → signed-in; the authorize URL is composed and bodies carry no tokens', async () => {
    const h = await harness()
    const initial = await call(h.app, 'GET', '/api/v1/account')
    expect(initial.statusCode).toBe(200)
    expect(initial.json()).toEqual({ state: 'signed-out', account: null, authorizing: null, lastErrorCode: null })

    const signingIn = await call(h.app, 'POST', '/api/v1/account/sign-in')
    expect(signingIn.statusCode).toBe(202)
    const authorizing = signingIn.json() as {
      state: string
      account: null
      authorizing: { authorizeUrl: string; startedAt: string }
      lastErrorCode: null
    }
    expect(authorizing.state).toBe('authorizing')
    expect(authorizing.account).toBeNull()
    expect(authorizing.lastErrorCode).toBeNull()
    const rawUrl = authorizing.authorizing.authorizeUrl
    expect(
      rawUrl.startsWith(
        `${CLOUD_URL}/authorize?response_type=code&client_id=infinia-desktop&redirect_uri=http%3A%2F%2F127.0.0.1%3A`,
      ),
    ).toBe(true)
    expect(rawUrl).toContain('&code_challenge_method=S256&')
    expect(rawUrl.endsWith('&scope=account')).toBe(true)
    expect(new URL(rawUrl).searchParams.get('redirect_uri')).toBe(lastHandle(h).redirectUri)
    // R17: neither response body ever carries an access or refresh token.
    expect(signingIn.body).not.toContain('at_')
    expect(signingIn.body).not.toContain('rt_')
    expect(signingIn.body).not.toContain(tokenSet().accessToken)
    expect(signingIn.body).not.toContain(tokenSet().refreshToken)
    expect(h.frames.filter((event) => event.type === 'account.updated')).toHaveLength(1)

    const state = new URL(rawUrl).searchParams.get('state')
    if (state === null) throw new Error('authorizeUrl carries no state')
    await completeSignIn(h, state)
    const signedIn = await call(h.app, 'GET', '/api/v1/account')
    expect(signedIn.statusCode).toBe(200)
    expect(signedIn.json()).toEqual({
      state: 'signed-in',
      account: account(),
      authorizing: null,
      lastErrorCode: null,
      offline: false,
    })
    expect(signedIn.body).not.toContain('at_')
    expect(signedIn.body).not.toContain('rt_')
    // The loopback answered the browser with the success page.
    const reply = lastHandle(h).replies[0]
    expect(reply?.status).toBe(200)
    expect(reply?.html).toContain('请返回 Infinia')
    expect(h.frames.filter((event) => event.type === 'account.updated')).toHaveLength(2)
  })

  it('E16 cancel returns to signed-out and closes the listener; the timeout does the same', async () => {
    const h = await harness()
    await signInToAuthorizing(h)
    const cancelled = await call(h.app, 'POST', '/api/v1/account/sign-in/cancel')
    expect(cancelled.statusCode).toBe(200)
    expect(cancelled.json()).toMatchObject({ state: 'signed-out', lastErrorCode: null })
    expect(lastHandle(h).closed).toBe(true)
    expect(h.frames.filter((event) => event.type === 'account.updated')).toHaveLength(2)

    const timeout = await harness()
    await signInToAuthorizing(timeout)
    timeout.clock.advance(300_000) // S-24: the authorization wait gives up after 5 minutes
    const expired = await call(timeout.app, 'GET', '/api/v1/account')
    expect(expired.json()).toMatchObject({ state: 'signed-out' })
    expect(lastHandle(timeout).closed).toBe(true)
  })

  it('E17 signing in while signed in answers 409 ACCOUNT_CONFLICT and leaves the state', async () => {
    const h = await harness({ seed: credentialBlob() })
    const res = await call(h.app, 'POST', '/api/v1/account/sign-in')
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ error: { code: 'ACCOUNT_CONFLICT' } })
    expect((await call(h.app, 'GET', '/api/v1/account')).json()).toMatchObject({ state: 'signed-in' })
  })

  it('E18 the authorize-page denial lands on signed-out with lastErrorCode null and a 200 page', async () => {
    const h = await harness()
    const state = await signInToAuthorizing(h)
    const handle = lastHandle(h)
    handle.emit({ error: 'access_denied', state })
    await vi.waitFor(() => expect(handle.replies).toHaveLength(1))
    const reply = handle.replies[0]
    expect(reply?.status).toBe(200)
    expect(reply?.html).toContain('已取消登录')
    const res = await call(h.app, 'GET', '/api/v1/account')
    expect(res.json()).toEqual({ state: 'signed-out', account: null, authorizing: null, lastErrorCode: null })
  })

  it('E19 sign-out revokes, clears the credentials, and a fresh service starts signed-out', async () => {
    const h = await harness({ seed: credentialBlob() })
    const res = await call(h.app, 'POST', '/api/v1/account/sign-out')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ state: 'signed-out', account: null })
    expect(h.client.calls.some((entry) => entry.method === 'revoke')).toBe(true)
    expect(h.credentials.blob).toBeNull()

    // Restart over the same credential store: still signed out (R16).
    const next = await harness({ seed: h.credentials.blob })
    expect((await call(next.app, 'GET', '/api/v1/account')).json()).toMatchObject({ state: 'signed-out' })
  })

  it('answers 401 UNAUTHORIZED without a bearer token (host-wide R1)', async () => {
    const h = await harness()
    const res = await h.app.inject({ method: 'GET', url: '/api/v1/account' })
    expect(res.statusCode).toBe(401)
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } })
  })

  it('an unconfigured cloud origin answers 422 UNPROCESSABLE_CLOUD_UNCONFIGURED', async () => {
    const h = await harness({ cloudUrl: '' })
    const res = await call(h.app, 'POST', '/api/v1/account/sign-in')
    expect(res.statusCode).toBe(422)
    expect(res.json()).toMatchObject({ error: { code: 'UNPROCESSABLE_CLOUD_UNCONFIGURED' } })
    expect((await call(h.app, 'GET', '/api/v1/account')).json()).toMatchObject({ state: 'signed-out' })
  })
})
