import { ACCESS_TOKENS, AUTH_CODES, REFRESH_TOKENS } from '@infinia/v2-cloud'
import { TokenSetSchema } from '@infinia/v2-protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CLOUD_PUBLIC_URL,
  cloudHarness,
  exchangeAuthorization,
  leaksToken,
  type CloudHarness,
  LOOPBACK_REDIRECT,
  PKCE_VERIFIER,
  pkceChallengeOf,
  portalCookieOf,
} from './helpers.js'

/**
 * App authorization over HTTP (card R10.15; specs/account E10–E14): consent,
 * the code exchange with its PKCE checks, the rotating refresh tokens with
 * their 60-second grace, and the idempotent revoke.
 */

let harness: CloudHarness
beforeEach(() => {
  harness = cloudHarness()
})
afterEach(() => harness.close())

async function portalCookie(): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/auth/sign-up',
    payload: { email: 'me@example.com', password: 'correct horse' },
  })
  expect(response.statusCode).toBe(201)
  return portalCookieOf(response)
}

async function exchangeOnce(cookie: string): Promise<{ accessToken: string; refreshToken: string }> {
  const set = await exchangeAuthorization(harness, cookie)
  return { accessToken: set.accessToken, refreshToken: set.refreshToken }
}

async function refresh(refreshToken: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/oauth/token',
    payload: { grantType: 'refresh_token', refreshToken },
  })
  return { status: response.statusCode, body: response.json() as Record<string, unknown> }
}

describe('authorization code + PKCE (S-24 E10–E12)', () => {
  it('E10 consents, exchanges the code and opens the account behind the access token', async () => {
    const cookie = await portalCookie()
    const state = 's'.repeat(43)
    const consented = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/authorize',
      headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
      payload: { redirectUri: LOOPBACK_REDIRECT, codeChallenge: pkceChallengeOf(PKCE_VERIFIER), state },
    })
    expect(consented.statusCode).toBe(200)
    const redirectTo = String(consented.json().redirectTo)
    expect(redirectTo.startsWith(`${LOOPBACK_REDIRECT}?code=ac_`)).toBe(true)
    expect(redirectTo.endsWith(`&state=${state}`)).toBe(true)
    expect(leaksToken(consented.body)).toBe(false)
    const code = new URL(redirectTo).searchParams.get('code')
    expect(code).toMatch(/^ac_/)
    const exchanged = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/token',
      payload: {
        grantType: 'authorization_code',
        code,
        codeVerifier: PKCE_VERIFIER,
        redirectUri: LOOPBACK_REDIRECT,
        deviceName: 'Infinia · macOS',
      },
    })
    expect(exchanged.statusCode).toBe(200)
    const set = TokenSetSchema.parse(exchanged.json())
    expect(set.expiresIn).toBe(1800)
    expect(set.refreshExpiresIn).toBe(2_592_000)
    expect(set.account.email).toBe('me@example.com')
    // The stored rows hold digests only, never the tokens on the wire.
    expect(harness.store.keysOf(ACCESS_TOKENS).every((key) => /^[0-9a-f]{64}$/.test(key))).toBe(true)
    expect(harness.store.keysOf(REFRESH_TOKENS).every((key) => /^[0-9a-f]{64}$/.test(key))).toBe(true)
    const devices = await harness.app.inject({ url: '/api/v1/account/devices', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(devices.json().items).toEqual([
      expect.objectContaining({ name: 'Infinia · macOS', current: false }),
    ])
    const me = await harness.app.inject({
      url: '/api/v1/oauth/account',
      headers: { authorization: `Bearer ${set.accessToken}` },
    })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toMatchObject({ id: set.account.id, email: 'me@example.com' })
  })

  it('E11 refuses a redirect address that is not the loopback callback, minting no code', async () => {
    const cookie = await portalCookie()
    for (const redirectUri of ['https://evil.example/account/callback', 'http://127.0.0.1:52341/other']) {
      const refused = await harness.app.inject({
        method: 'POST',
        url: '/api/v1/oauth/authorize',
        headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
        payload: { redirectUri, codeChallenge: 'c'.repeat(43), state: 's'.repeat(43) },
      })
      expect(refused.statusCode).toBe(400)
      expect(refused.json().error.code).toBe('INVALID_REDIRECT_URI')
    }
    expect(harness.store.keysOf(AUTH_CODES)).toEqual([])
  })

  it('E12 voids the code after a failed verifier, so the right one cannot use it either', async () => {
    const cookie = await portalCookie()
    await exchangeOnce(cookie) // warms the throttles the way a real flow would
    const consented = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/authorize',
      headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
      payload: { redirectUri: LOOPBACK_REDIRECT, codeChallenge: 'c'.repeat(43), state: 's'.repeat(43) },
    })
    const code = new URL(String(consented.json().redirectTo)).searchParams.get('code')
    const wrong = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/token',
      payload: { grantType: 'authorization_code', code, codeVerifier: 'w'.repeat(43), redirectUri: LOOPBACK_REDIRECT },
    })
    expect(wrong.statusCode).toBe(400)
    expect(wrong.json().error.code).toBe('INVALID_GRANT')
    const right = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/token',
      payload: { grantType: 'authorization_code', code, codeVerifier: PKCE_VERIFIER, redirectUri: LOOPBACK_REDIRECT },
    })
    expect(right.statusCode).toBe(400)
    expect(right.json().error.code).toBe('INVALID_GRANT')
  })
})

describe('refresh rotation and revoke (S-24 E13, E14)', () => {
  it('E13 replays only past the 60-second grace, and the replay ends the session', async () => {
    const cookie = await portalCookie()
    const first = await exchangeOnce(cookie)
    const rotated = await refresh(first.refreshToken)
    expect(rotated.status).toBe(200)
    const second = TokenSetSchema.parse(rotated.body)
    expect(second.refreshToken).not.toBe(first.refreshToken)
    harness.clock.advance(60_001)
    const replayed = await refresh(first.refreshToken)
    expect(replayed.status).toBe(400)
    expect(replayed.body).toEqual({ error: { code: 'INVALID_GRANT', message: expect.any(String) } })
    const latest = (await harness.audit.recent(1))[0]
    expect(latest).toMatchObject({ action: 'refresh_reuse' })
    const afterDeath = await refresh(second.refreshToken)
    expect(afterDeath.status).toBe(400)
    expect((afterDeath.body.error as { code?: unknown }).code).toBe('INVALID_GRANT')
    const me = await harness.app.inject({
      url: '/api/v1/oauth/account',
      headers: { authorization: `Bearer ${first.accessToken}` },
    })
    expect(me.statusCode).toBe(401)
    expect(me.json().error.code).toBe('UNAUTHORIZED')
  })

  it('serves the replaced token again within the 60-second grace, without auditing a replay', async () => {
    const cookie = await portalCookie()
    const first = await exchangeOnce(cookie)
    const rotated = await refresh(first.refreshToken)
    expect(rotated.status).toBe(200)
    const retry = await refresh(first.refreshToken)
    expect(retry.status).toBe(200)
    const second = TokenSetSchema.parse(retry.body)
    expect(second.refreshToken).not.toBe(first.refreshToken)
    const actions = (await harness.audit.recent(50)).map((row) => row.action)
    expect(actions).not.toContain('refresh_reuse')
  })

  it('E14 revokes idempotently and the refresh dies with it', async () => {
    const cookie = await portalCookie()
    const { refreshToken } = await exchangeOnce(cookie)
    for (let call = 0; call < 2; call += 1) {
      const revoked = await harness.app.inject({ method: 'POST', url: '/api/v1/oauth/revoke', payload: { refreshToken } })
      expect(revoked.statusCode).toBe(204)
    }
    const after = await refresh(refreshToken)
    expect(after.status).toBe(400)
    expect((after.body.error as { code?: unknown }).code).toBe('INVALID_GRANT')
  })
})

describe('guards of the OAuth routes', () => {
  it('answers 401 without a bearer on GET /oauth/account', async () => {
    const response = await harness.app.inject('/api/v1/oauth/account')
    expect(response.statusCode).toBe(401)
    expect(response.json().error.code).toBe('UNAUTHORIZED')
  })

  it('refuses an unauthenticated consent and a consent from a foreign origin', async () => {
    const anonymous = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/authorize',
      payload: { redirectUri: LOOPBACK_REDIRECT, codeChallenge: 'c'.repeat(43), state: 's'.repeat(43) },
    })
    expect(anonymous.statusCode).toBe(401)
    expect(anonymous.json().error.code).toBe('UNAUTHORIZED')
    const cookie = await portalCookie()
    const foreign = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/authorize',
      headers: { cookie: `infinia_portal=${cookie}`, origin: 'https://evil.example' },
      payload: { redirectUri: LOOPBACK_REDIRECT, codeChallenge: 'c'.repeat(43), state: 's'.repeat(43) },
    })
    expect(foreign.statusCode).toBe(403)
    expect(foreign.json().error.code).toBe('FORBIDDEN_ORIGIN')
  })

  it('deny redirects with access_denied and mints no code', async () => {
    const cookie = await portalCookie()
    const denied = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/oauth/authorize/deny',
      headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
      payload: { redirectUri: LOOPBACK_REDIRECT, state: 's'.repeat(43) },
    })
    expect(denied.statusCode).toBe(200)
    expect(String(denied.json().redirectTo)).toContain('error=access_denied')
    expect(harness.store.keysOf(AUTH_CODES)).toEqual([])
  })

  it('refuses a revoke whose body carries no refresh token', async () => {
    const refused = await harness.app.inject({ method: 'POST', url: '/api/v1/oauth/revoke', payload: {} })
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error).toMatchObject({ code: 'INVALID_BODY', details: { path: 'refreshToken' } })
  })
})
