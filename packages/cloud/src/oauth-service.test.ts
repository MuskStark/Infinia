import { FakeClock, type TokenSet } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { AuditLog } from './audit.js'
import { CloudError } from './errors.js'
import { createMutex } from './mutex.js'
import { OAuthService } from './oauth-service.js'
import { RateLimiter } from './rate-limiter.js'
import {
  ACCESS_TOKENS,
  ACCOUNTS,
  AUTH_CODES,
  AuthCodeRowSchema,
  DEVICES,
  DeviceRowSchema,
  REFRESH_TOKENS,
} from './rows.js'
import { refreshTokenOf } from './sessions.js'
import { sha256HexOfText } from './sha256.js'
import { base64Url, digestOf } from './tokens.js'
import { FakeCloudStore, ScriptedBytes } from './testing.js'

const BASE = 1_000_000_000
const ACCOUNT_ID = 'acc_000000000001'
const EMAIL = 'me@example.com'
const IP = '203.0.113.7'
const DAY = 24 * 60 * 60 * 1000
const REDIRECT = 'http://127.0.0.1:52341/account/callback'
const VERIFIER = 'k'.repeat(43)
const WRONG_VERIFIER = 'z'.repeat(43)
const STATE = 'S'.repeat(43)

/** The spec's S256 challenge: base64url of the SHA-256 of the verifier's UTF-8 bytes. */
async function s256Of(text: string): Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
}

const CHALLENGE = await s256Of(VERIFIER)
const TOKEN_TEXT = /(at|rt|ac)_[A-Za-z0-9_-]{43}/
const COLLECTIONS = [
  'accounts',
  'authCodes',
  'devices',
  'refreshTokens',
  'accessTokens',
  'audit',
  'portalSessions',
  'emailTokens',
  'packages',
  'catalogState',
]

interface Harness {
  store: FakeCloudStore
  clock: FakeClock
  audit: AuditLog
  oauth: OAuthService
}

async function makeOauth(limiter?: RateLimiter): Promise<Harness> {
  const store = new FakeCloudStore()
  const clock = new FakeClock(BASE)
  const audit = new AuditLog(store, clock)
  const oauth = new OAuthService({
    store,
    bytes: new ScriptedBytes(),
    limiter: limiter ?? new RateLimiter({}, clock),
    audit,
    clock,
    mutex: createMutex(),
  })
  store.seed(
    ACCOUNTS,
    EMAIL,
    {
      id: ACCOUNT_ID,
      email: EMAIL,
      passwordHash: 'scrypt$32768$8$1$c2FsdA$aGFzaA',
      displayName: 'Me',
      avatarUrl: null,
      emailVerified: true,
      isAdmin: false,
      isPublisher: false,
      createdAt: new Date(BASE).toISOString(),
    },
    ACCOUNT_ID,
  )
  return { store, clock, audit, oauth }
}

/** The CloudError a call refuses with; fails the test when the call succeeds. */
async function refusalOf(run: () => Promise<unknown>): Promise<CloudError> {
  try {
    await run()
  } catch (error) {
    if (error instanceof CloudError) return error
    throw error
  }
  throw new Error('expected the call to refuse')
}

/** Everything at rest in the store, keys included, as one string. */
async function dumpOf(store: FakeCloudStore): Promise<string> {
  const parts: string[] = []
  for (const name of COLLECTIONS) {
    for (const doc of await store.list(name)) parts.push(name, doc.key, JSON.stringify(doc.value))
  }
  return parts.join('\n')
}

/** Runs the whole E10 sign-in: consent, callback code, token exchange. */
async function signIn(h: Harness, deviceName = 'Infinia · macOS'): Promise<TokenSet> {
  const redirectTo = await h.oauth.authorize({
    accountId: ACCOUNT_ID,
    ip: IP,
    body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE },
  })
  const code = new URL(redirectTo).searchParams.get('code') ?? ''
  return h.oauth.token({
    body: { grantType: 'authorization_code', code, codeVerifier: VERIFIER, redirectUri: REDIRECT, deviceName },
    ip: IP,
  })
}

describe('OAuthService', () => {
  it('E10 应用授权登录全流程：同意、换取、设备会话、只存散列、取账号', async () => {
    const h = await makeOauth()
    const redirectTo = await h.oauth.authorize({
      accountId: ACCOUNT_ID,
      ip: IP,
      body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE },
    })
    expect(redirectTo).toMatch(new RegExp(`^${REDIRECT}\\?code=ac_[A-Za-z0-9_-]{43}&state=${STATE}$`))
    const code = new URL(redirectTo).searchParams.get('code') ?? ''

    const set = await h.oauth.token({
      body: { grantType: 'authorization_code', code, codeVerifier: VERIFIER, redirectUri: REDIRECT, deviceName: 'Infinia · macOS' },
      ip: IP,
    })
    expect(set.accessToken).toMatch(/^at_[A-Za-z0-9_-]{43}$/)
    expect(set.refreshToken).toMatch(/^rt_[A-Za-z0-9_-]{43}$/)
    expect(set.expiresIn).toBe(1800)
    expect(set.refreshExpiresIn).toBe(2592000)
    expect(set.account).toMatchObject({ id: ACCOUNT_ID, email: EMAIL })

    // R10: exactly one device session, named from `deviceName`, and the access
    // token points at it — the source field the host derives `current` from.
    const devices = await h.store.find(DEVICES, ACCOUNT_ID)
    expect(devices).toHaveLength(1)
    const device = DeviceRowSchema.parse(devices[0]?.value)
    expect(device.id).toMatch(/^ses_[0-9a-f]{12}$/)
    expect(device.name).toBe('Infinia · macOS')
    expect(device.revokedAt).toBeNull()
    expect(device.expiresAt).toBe(BASE + 30 * DAY)
    const accessKey = (await h.store.keysOf(ACCESS_TOKENS))[0]
    expect(accessKey).toBe(await digestOf(set.accessToken))
    expect(await h.store.get(ACCESS_TOKENS, accessKey ?? '')).toEqual({
      accountId: ACCOUNT_ID,
      deviceId: device.id,
      expiresAt: BASE + 1_800_000,
    })

    // R9/R19: audit lines for consent and issuance; nothing but digests at rest.
    expect((await h.audit.recent(10)).map((row) => row.action)).toEqual(['token_issued', 'authorize'])
    const dump = await dumpOf(h.store)
    expect(dump).not.toMatch(TOKEN_TEXT)
    expect(dump).not.toContain(set.accessToken)
    expect(dump).not.toContain(set.refreshToken)
    expect(dump).not.toContain(code)
    expect(h.store.keysOf(REFRESH_TOKENS)).toHaveLength(1)
    expect(h.store.keysOf(REFRESH_TOKENS)[0]).toMatch(/^[0-9a-f]{64}$/)
    expect(h.store.keysOf(AUTH_CODES)).toEqual([])

    // The second leg of E10: the access token opens GET /oauth/account.
    expect(await h.oauth.accountOfAccessToken(set.accessToken)).toEqual(set.account)
  })

  it('E11 授权：回调地址不合规 → INVALID_REDIRECT_URI，不签发授权码', async () => {
    const h = await makeOauth()
    for (const redirectUri of ['https://evil.example/account/callback', 'http://127.0.0.1:52341/other']) {
      const error = await refusalOf(() =>
        h.oauth.authorize({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri, codeChallenge: CHALLENGE, state: STATE } }),
      )
      expect(error.code).toBe('INVALID_REDIRECT_URI')
      expect(error.details).toEqual({ path: 'redirectUri' })
      expect(error.status).toBe(400)
    }
    expect(h.store.keysOf(AUTH_CODES)).toEqual([])
    expect((await h.audit.recent(10)).length).toBe(0)
    // R7 edge of the loopback grammar itself: port bounds.
    expect((await refusalOf(async () => h.oauth.validateRedirectUri('http://127.0.0.1:0/account/callback'))).code).toBe('INVALID_REDIRECT_URI')
    expect((await refusalOf(async () => h.oauth.validateRedirectUri('http://127.0.0.1:65536/account/callback'))).code).toBe('INVALID_REDIRECT_URI')
    expect(() => h.oauth.validateRedirectUri(REDIRECT)).not.toThrow()
  })

  it('E12 授权：PKCE 不符 → 码作废，重试与换跳转地址同样 INVALID_GRANT', async () => {
    const h = await makeOauth()
    const redirectTo = await h.oauth.authorize({
      accountId: ACCOUNT_ID,
      ip: IP,
      body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE },
    })
    const code = new URL(redirectTo).searchParams.get('code') ?? ''
    const body = { grantType: 'authorization_code', code, codeVerifier: WRONG_VERIFIER, redirectUri: REDIRECT }
    expect((await refusalOf(() => h.oauth.token({ body, ip: IP }))).code).toBe('INVALID_GRANT')
    expect((await refusalOf(() => h.oauth.token({ body: { ...body, codeVerifier: VERIFIER }, ip: IP }))).code).toBe('INVALID_GRANT')
    expect(h.store.keysOf(AUTH_CODES)).toEqual([])
    expect(h.store.keysOf(DEVICES)).toEqual([])

    // The other R8 half: redirect_uri must be literally the issued one.
    const second = new URL(
      await h.oauth.authorize({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE } }),
    ).searchParams.get('code') ?? ''
    const mismatch = { grantType: 'authorization_code', code: second, codeVerifier: VERIFIER, redirectUri: 'http://127.0.0.1:59999/account/callback' }
    expect((await refusalOf(() => h.oauth.token({ body: mismatch, ip: IP }))).code).toBe('INVALID_GRANT')
    expect((await refusalOf(() => h.oauth.token({ body: { ...mismatch, redirectUri: REDIRECT }, ip: IP }))).code).toBe('INVALID_GRANT')

    // A challenge registered as the hex digest never matches: S256 is base64url
    // of the digest bytes (specs/account「资源形状」), even with the right verifier.
    const hexCode = new URL(
      await h.oauth.authorize({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: REDIRECT, codeChallenge: await sha256HexOfText(VERIFIER), state: STATE } }),
    ).searchParams.get('code') ?? ''
    expect(
      (await refusalOf(() => h.oauth.token({
        body: { grantType: 'authorization_code', code: hexCode, codeVerifier: VERIFIER, redirectUri: REDIRECT },
        ip: IP,
      }))).code,
    ).toBe('INVALID_GRANT')
  })

  it('E13 刷新轮换与重放：轮换成功、重放作废整会话并记审计、三试仅拒', async () => {
    const h = await makeOauth()
    const first = await signIn(h)
    const [device] = await h.store.find(DEVICES, ACCOUNT_ID)
    const deviceId = DeviceRowSchema.parse(device?.value).id

    h.clock.advance(2 * 60 * 60 * 1000)
    const second = await h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP })
    expect(second.refreshToken).not.toBe(first.refreshToken)
    expect(second.accessToken).not.toBe(first.accessToken)
    expect(second.account).toEqual(first.account)
    // The old token is now `previous`, stamped with the moment of its
    // replacement; the new one is current; the session expiry slid forward 30
    // days from the refresh instant.
    expect(await refreshTokenOf(h.store, await digestOf(first.refreshToken))).toEqual({
      deviceId,
      previous: true,
      rotatedAt: BASE + 2 * 60 * 60 * 1000,
    })
    expect(await refreshTokenOf(h.store, await digestOf(second.refreshToken))).toEqual({ deviceId, previous: false, rotatedAt: null })
    const rotated = DeviceRowSchema.parse((await h.store.get(DEVICES, deviceId)) ?? null)
    expect(rotated.expiresAt).toBe(BASE + 2 * 60 * 60 * 1000 + 30 * DAY)

    // Past the 60-second grace the replaced token is a replay: the session dies.
    h.clock.advance(61_000)
    const replay = await refusalOf(() => h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP }))
    expect(replay.code).toBe('INVALID_GRANT')
    // After revocation the surviving token is refused too, without another audit line.
    expect((await refusalOf(() => h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: second.refreshToken }, ip: IP }))).code).toBe('INVALID_GRANT')
    const rows = await h.audit.recent(10)
    expect(rows.map((row) => row.action)).toEqual(['refresh_reuse', 'token_issued', 'token_issued', 'authorize'])
    await expect(h.oauth.accountOfAccessToken(first.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(h.oauth.accountOfAccessToken(second.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('宽限期内的重试照常轮换：新令牌可用、旧行戳不变、不记 refresh_reuse', async () => {
    const h = await makeOauth()
    const first = await signIn(h)
    const [deviceDoc] = await h.store.find(DEVICES, ACCOUNT_ID)
    const deviceId = DeviceRowSchema.parse(deviceDoc?.value).id
    // The refresh below succeeds but its answer is "lost" — the client still
    // holds rt_1 and retries it ten seconds after the replacement.
    h.clock.advance(30_000)
    const second = await h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP })
    h.clock.advance(10_000)
    const retried = await h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP })
    expect(retried.refreshToken).not.toBe(second.refreshToken)
    // The fresh pair is fully usable — the new access token opens the account
    // and the new refresh token rotates again without a fuss.
    expect(await h.oauth.accountOfAccessToken(retried.accessToken)).toEqual(retried.account)
    const next = await h.oauth.refresh(retried.refreshToken)
    expect(await h.oauth.accountOfAccessToken(next.accessToken)).toEqual(next.account)
    // Row stamps: the retried token keeps its original moment (its grace is
    // not extended by retries); the superseded second token carries this
    // rotation's moment.
    expect(await refreshTokenOf(h.store, await digestOf(first.refreshToken))).toEqual({ deviceId, previous: true, rotatedAt: BASE + 30_000 })
    expect(await refreshTokenOf(h.store, await digestOf(second.refreshToken))).toEqual({ deviceId, previous: true, rotatedAt: BASE + 40_000 })
    // No revocation, no refresh_reuse — three issuances and the consent line.
    expect((await h.audit.recent(10)).map((row) => row.action)).toEqual(['token_issued', 'token_issued', 'token_issued', 'authorize'])
    const device = DeviceRowSchema.parse((await h.store.get(DEVICES, deviceId)) ?? null)
    expect(device.expiresAt).toBe(BASE + 40_000 + 30 * DAY)
    expect(device.revokedAt).toBeNull()
  })

  it('宽限期内重试后：旧访问令牌失效、出宽限的旧刷新令牌按重放作废', async () => {
    const h = await makeOauth()
    const first = await signIn(h)
    const [deviceDoc] = await h.store.find(DEVICES, ACCOUNT_ID)
    const deviceId = DeviceRowSchema.parse(deviceDoc?.value).id
    h.clock.advance(30_000)
    const second = await h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP })
    h.clock.advance(10_000)
    const retried = await h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP })
    // The rotation retires the session's outstanding access tokens — the
    // client only ever holds the pair of the latest answer.
    await expect(h.oauth.accountOfAccessToken(first.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(h.oauth.accountOfAccessToken(second.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    expect(await h.oauth.accountOfAccessToken(retried.accessToken)).toEqual(retried.account)
    // rt_1's own grace ran out 60 seconds after ITS replacement: presenting
    // it now is the replay, and it ends the session.
    h.clock.advance(61_000)
    expect((await refusalOf(() => h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: first.refreshToken }, ip: IP }))).code).toBe('INVALID_GRANT')
    expect((await h.audit.recent(10)).filter((row) => row.action === 'refresh_reuse')).toHaveLength(1)
    const device = DeviceRowSchema.parse((await h.store.get(DEVICES, deviceId)) ?? null)
    expect(device.revokedAt).not.toBeNull()
  })

  it('E14 吊销：两次都幂等，之后刷新与访问令牌都失效', async () => {
    const h = await makeOauth()
    const set = await signIn(h)
    await h.oauth.revoke(set.refreshToken)
    await h.oauth.revoke(set.refreshToken)
    await h.oauth.revoke(`rt_${'x'.repeat(43)}`)
    expect((await refusalOf(() => h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: set.refreshToken }, ip: IP }))).code).toBe('INVALID_GRANT')
    await expect(h.oauth.accountOfAccessToken(set.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const device = DeviceRowSchema.parse((await h.store.find(DEVICES, ACCOUNT_ID))[0]?.value)
    expect(device.revokedAt).not.toBeNull()
  })

  it('grantType 不是两个已知值之一 → UNSUPPORTED_GRANT_TYPE，先于其余校验', async () => {
    const h = await makeOauth()
    expect(
      (await refusalOf(() => h.oauth.token({ body: { grantType: 'password', username: 'a', password: 'b' }, ip: IP }))).code,
    ).toBe('UNSUPPORTED_GRANT_TYPE')
    expect((await refusalOf(() => h.oauth.token({ body: {}, ip: IP }))).code).toBe('UNSUPPORTED_GRANT_TYPE')
    expect((await refusalOf(() => h.oauth.token({ body: 'not an object', ip: IP }))).code).toBe('UNSUPPORTED_GRANT_TYPE')
    expect((await h.audit.recent(10)).length).toBe(0)
  })

  it('节流 token 端点超限 → RATE_LIMITED 且带 retryAfterSec', async () => {
    const h = await makeOauth(new RateLimiter({ token: { limit: 1, windowMs: 60_000 } }, new FakeClock(BASE)))
    const set = await signIn(h)
    const error = await refusalOf(() => h.oauth.token({ body: { grantType: 'refresh_token', refreshToken: set.refreshToken }, ip: IP }))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
    expect(error.retryAfterSec).toBeGreaterThan(0)
  })

  it('同一授权码并发消费两次，只有一次成功', async () => {
    const h = await makeOauth()
    const redirectTo = await h.oauth.authorize({
      accountId: ACCOUNT_ID,
      ip: IP,
      body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE },
    })
    const code = new URL(redirectTo).searchParams.get('code') ?? ''
    const body = { grantType: 'authorization_code', code, codeVerifier: VERIFIER, redirectUri: REDIRECT }
    const attempts = await Promise.allSettled([h.oauth.token({ body, ip: IP }), h.oauth.token({ body, ip: IP })])
    const fulfilled = attempts.filter((attempt) => attempt.status === 'fulfilled')
    const refused = attempts.filter((attempt) => attempt.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect((refused[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'INVALID_GRANT' })
    expect(h.store.keysOf(AUTH_CODES)).toEqual([])
    expect(h.store.keysOf(DEVICES)).toHaveLength(1)
  })

  it('deny 回跳 access_denied 并记审计；不合规回跳同样拒绝', async () => {
    const h = await makeOauth()
    const redirectTo = await h.oauth.deny({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: REDIRECT, state: STATE } })
    expect(redirectTo).toBe(`${REDIRECT}?error=access_denied&state=${STATE}`)
    expect((await h.audit.recent(5)).map((row) => row.action)).toEqual(['authorize_denied'])
    const error = await refusalOf(() => h.oauth.deny({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: 'https://evil.example', state: STATE } }))
    expect(error.code).toBe('INVALID_REDIRECT_URI')
    expect((await h.audit.recent(5)).length).toBe(1)
  })

  it('正文不合法 → INVALID_BODY，details.path 取第一条 issue', async () => {
    const h = await makeOauth()
    const error = await refusalOf(() =>
      h.oauth.authorize({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: REDIRECT, codeChallenge: 'short', state: STATE } }),
    )
    expect(error.code).toBe('INVALID_BODY')
    expect(error.details).toEqual({ path: 'codeChallenge' })
    const extra = await refusalOf(() =>
      h.oauth.authorize({ accountId: ACCOUNT_ID, ip: IP, body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE, scope: 'all' } }),
    )
    expect(extra.details).toEqual({ path: 'scope' })
  })

  it('访问令牌过期或账号缺失 → UNAUTHORIZED', async () => {
    const h = await makeOauth()
    const set = await signIn(h)
    expect(await h.oauth.accountOfAccessToken(set.accessToken)).toEqual(set.account)
    h.clock.advance(1_800_000 - 1)
    expect(await h.oauth.accountOfAccessToken(set.accessToken)).toEqual(set.account)
    h.clock.advance(1)
    await expect(h.oauth.accountOfAccessToken(set.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    const fresh = await signIn(h)
    await h.store.delete(ACCOUNTS, EMAIL)
    await expect(h.oauth.accountOfAccessToken(fresh.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('授权码行按 AuthCodeRowSchema 落库，10 分钟后过期', async () => {
    const h = await makeOauth()
    const redirectTo = await h.oauth.authorize({
      accountId: ACCOUNT_ID,
      ip: IP,
      body: { redirectUri: REDIRECT, codeChallenge: CHALLENGE, state: STATE },
    })
    const code = new URL(redirectTo).searchParams.get('code') ?? ''
    const digest = await digestOf(code)
    expect(AuthCodeRowSchema.parse(await h.store.get(AUTH_CODES, digest))).toEqual({
      accountId: ACCOUNT_ID,
      redirectUri: REDIRECT,
      codeChallenge: CHALLENGE,
      state: STATE,
      expiresAt: BASE + 600_000,
    })
    h.clock.advance(600_000)
    expect(
      (await refusalOf(() => h.oauth.token({
        body: { grantType: 'authorization_code', code, codeVerifier: VERIFIER, redirectUri: REDIRECT },
        ip: IP,
      }))).code,
    ).toBe('INVALID_GRANT')
  })
})
