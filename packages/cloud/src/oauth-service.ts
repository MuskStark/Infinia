import type { Account, ByteSource, Clock, CloudStore, TokenSet } from '@infinia/v2-protocol'
import {
  JsonValueSchema,
  LoopbackRedirectSchema,
  OAuthAuthorizeBodySchema,
  OAuthDenyBodySchema,
  OAuthTokenRequestSchema,
} from '@infinia/v2-protocol'
import type { z } from 'zod'

import type { AuditLog } from './audit.js'
import { CloudError } from './errors.js'
import { newDeviceId } from './ids.js'
import type { Mutex } from './mutex.js'
import { throttleOf } from './rate-limiter.js'
import type { RateLimiter, RateLimitVerdict } from './rate-limiter.js'
import {
  ACCESS_TOKENS,
  AccountRowSchema,
  type AccountRow,
  ACCOUNTS,
  AUTH_CODES,
  AuthCodeRowSchema,
  DEVICES,
  readRow,
  REFRESH_TOKENS,
  RefreshTokenRowSchema,
  toAccount,
} from './rows.js'
import {
  ACCESS_TOKEN_TTL_SEC,
  activeDevice,
  dropDeviceTokens,
  insertRefreshToken,
  refreshTokenOf,
  resolveAccessToken,
  revokeDevices,
  REFRESH_TOKEN_TTL_SEC,
} from './sessions.js'
import { base64Url, digestOf, mintToken } from './tokens.js'

/**
 * App authorization (specs/account R7–R11, R19): the only client is the
 * built-in public `infinia-desktop`, so the whole flow is an authorization
 * code + PKCE handed across the browser to a loopback callback. Codes are
 * one-use (consumed by an atomic delete), refresh tokens rotate on every use,
 * a replaced one presented again past its grace ends the whole device
 * session, and nothing but the SHA-256 of a token ever reaches the store.
 * The service is pure: storage,
 * randomness, throttling, the audit trail, time and serialisation arrive
 * injected — the HTTP host (card R10.14) wraps it with routes.
 */

/** Lifespan of an authorization code (specs/account R9: 600 seconds). */
export const AUTH_CODE_TTL_MS = 600_000

/**
 * How long a replaced refresh token still rotates without being called a
 * replay: the window a client has to retry a refresh whose rotation succeeded
 * but whose response was lost before it arrived (specs/account「刷新令牌轮换」
 * 2026-12-12 复核补).
 */
export const REFRESH_GRACE_MS = 60_000

export interface OAuthServiceOptions {
  store: CloudStore
  bytes: ByteSource
  limiter: RateLimiter
  audit: AuditLog
  clock: Clock
  mutex: Mutex
}

/** What the locked refresh step decided: a rotated token set, or a replay to audit. */
type RotateResult = { kind: 'issued'; set: TokenSet } | { kind: 'replayed'; accountId: string }

/** The one refusal every bad grant answers with (specs/account R9: no details). */
function invalidGrant(): CloudError {
  return new CloudError('INVALID_GRANT', 'the grant is unknown, expired, already used or does not match')
}

function throwIfThrottled(verdict: RateLimitVerdict): void {
  const refused = throttleOf(verdict)
  if (refused !== null) throw refused
}

/** The named body field when it is a string, else `null` — for checks that run before the schema does. */
function stringFieldOf(body: unknown, field: string): string | null {
  if (typeof body !== 'object' || body === null) return null
  const value = (body as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : null
}

/**
 * `INVALID_BODY` whose `details.path` names the offending field: the first
 * issue's first path segment. An unrecognized key carries no path in zod v4 —
 * its `keys` do — and a root-level failure names the body itself.
 */
function pathSegmentOf(issue: z.core.$ZodIssue | undefined): string {
  const segment = issue?.path[0]
  if (segment !== undefined) return String(segment)
  if (issue?.code === 'unrecognized_keys') {
    const key = issue.keys[0]
    if (key !== undefined) return String(key)
  }
  return 'body'
}

function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body)
  if (parsed.success) return parsed.data
  throw new CloudError('INVALID_BODY', 'the request body does not match the schema', {
    details: { path: pathSegmentOf(parsed.error.issues[0]) },
  })
}

/** `deviceName` trimmed, defaulting to `Infinia`, capped at 80 characters (specs/account R10). */
function deviceNameOf(deviceName: string | undefined): string {
  const trimmed = deviceName?.trim() ?? ''
  return (trimmed.length > 0 ? trimmed : 'Infinia').slice(0, 80)
}

/** Raw SHA-256 of a string's UTF-8 bytes — the S256 transform PKCE compares with. */
async function sha256Bytes(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

export class OAuthService {
  private readonly store: CloudStore
  private readonly bytes: ByteSource
  private readonly limiter: RateLimiter
  private readonly audit: AuditLog
  private readonly clock: Clock
  private readonly mutex: Mutex

  constructor(options: OAuthServiceOptions) {
    this.store = options.store
    this.bytes = options.bytes
    this.limiter = options.limiter
    this.audit = options.audit
    this.clock = options.clock
    this.mutex = options.mutex
  }

  /** S-24 R7: anything but a loopback `http://127.0.0.1:<port>/account/callback` is refused. */
  validateRedirectUri(redirectUri: string): void {
    if (!LoopbackRedirectSchema.safeParse(redirectUri).success) {
      throw new CloudError('INVALID_REDIRECT_URI', 'redirect_uri must be a loopback http://127.0.0.1:<port>/account/callback address', {
        details: { path: 'redirectUri' },
      })
    }
  }

  /** Consent: mints a one-use code and returns the loopback address to redirect to. */
  async authorize(input: { accountId: string; ip: string; body: unknown }): Promise<string> {
    throwIfThrottled(this.limiter.hit('authorize', input.ip))
    // R7 runs before the body schema: a malformed loopback address must never
    // yield a code, whatever else is wrong with the body (E11).
    const redirectUri = stringFieldOf(input.body, 'redirectUri')
    if (redirectUri !== null) this.validateRedirectUri(redirectUri)
    const body = parseBody(OAuthAuthorizeBodySchema, input.body)
    const now = this.clock.now()
    const code = mintToken('code', this.bytes)
    const row = {
      accountId: input.accountId,
      redirectUri: body.redirectUri,
      codeChallenge: body.codeChallenge,
      state: body.state,
      expiresAt: now + AUTH_CODE_TTL_MS,
    }
    await this.store.insert(AUTH_CODES, await digestOf(code), JsonValueSchema.parse(row))
    await this.audit.record({ action: 'authorize', accountId: input.accountId, ip: input.ip })
    return `${body.redirectUri}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(body.state)}`
  }

  /** Refusal: no code is minted; the loopback address carries `error=access_denied`. */
  async deny(input: { accountId: string; ip: string; body: unknown }): Promise<string> {
    const redirectUri = stringFieldOf(input.body, 'redirectUri')
    if (redirectUri !== null) this.validateRedirectUri(redirectUri)
    const body = parseBody(OAuthDenyBodySchema, input.body)
    await this.audit.record({ action: 'authorize_denied', accountId: input.accountId, ip: input.ip })
    return `${body.redirectUri}?error=access_denied&state=${encodeURIComponent(body.state)}`
  }

  /** `POST /oauth/token`: throttled dispatch to the two grants. */
  async token(input: { body: unknown; ip: string }): Promise<TokenSet> {
    throwIfThrottled(this.limiter.hit('token', input.ip))
    const grantType = stringFieldOf(input.body, 'grantType')
    if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
      throw new CloudError('UNSUPPORTED_GRANT_TYPE', 'grantType must be "authorization_code" or "refresh_token"')
    }
    const body = parseBody(OAuthTokenRequestSchema, input.body)
    const now = this.clock.now()
    if (body.grantType === 'authorization_code') {
      const set = await this.mutex.run(() => this.exchange(body, now))
      await this.audit.record({ action: 'token_issued', accountId: set.account.id, ip: input.ip })
      return set
    }
    const rotated = await this.mutex.run(() => this.rotate(body.refreshToken, now))
    if (rotated.kind === 'replayed') {
      await this.audit.record({ action: 'refresh_reuse', accountId: rotated.accountId, ip: input.ip })
      throw invalidGrant()
    }
    await this.audit.record({ action: 'token_issued', accountId: rotated.set.account.id, ip: input.ip })
    return rotated.set
  }

  /** The callback side of the exchange, outside the token endpoint's throttle. */
  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string; deviceName?: string }): Promise<TokenSet> {
    return this.mutex.run(() => this.exchange(input, this.clock.now()))
  }

  /** The refresh entry the local client uses when an access token has run out. */
  async refresh(refreshToken: string): Promise<TokenSet> {
    const rotated = await this.mutex.run(() => this.rotate(refreshToken, this.clock.now()))
    if (rotated.kind === 'replayed') throw invalidGrant()
    return rotated.set
  }

  /** Ends the device session the refresh token belongs to; unknown tokens are no-ops (idempotent). */
  async revoke(refreshToken: string): Promise<void> {
    await this.mutex.run(async () => {
      const row = await refreshTokenOf(this.store, await digestOf(refreshToken))
      if (row === null) return
      const now = this.clock.now()
      const device = await activeDevice(this.store, row.deviceId, now)
      if (device === null) return
      await this.store.put(
        DEVICES,
        device.id,
        JsonValueSchema.parse({ ...device, revokedAt: now, lastSeenAt: new Date(now).toISOString() }),
        device.accountId,
      )
      await dropDeviceTokens(this.store, device.id)
    })
  }

  /** The account a live access token opens; expired, revoked or unknown is `UNAUTHORIZED` (R9). */
  async accountOfAccessToken(accessToken: string): Promise<Account> {
    const resolved = await resolveAccessToken(this.store, await digestOf(accessToken), this.clock.now())
    if (resolved === null) throw new CloudError('UNAUTHORIZED', 'the access token is unknown, expired or revoked')
    const account = await this.accountRowOf(resolved.accountId)
    if (account === null) throw new CloudError('UNAUTHORIZED', 'the account of this access token no longer exists')
    return toAccount(account)
  }

  /**
   * The locked half of the authorization-code grant. The code is consumed by
   * an atomic delete before anything else is checked, so a second attempt —
   * with the right verifier or not — finds nothing (R8, E12); only then must
   * the redirect address match literally and the S256 challenge (base64url of
   * the verifier's SHA-256, specs/account「资源形状」) equal the registered one.
   */
  private async exchange(
    input: { code: string; codeVerifier: string; redirectUri: string; deviceName?: string | undefined },
    now: number,
  ): Promise<TokenSet> {
    const digest = await digestOf(input.code)
    const row = await readRow(this.store, AUTH_CODES, digest, AuthCodeRowSchema)
    if (row === null || row.expiresAt <= now) throw invalidGrant()
    if (!(await this.store.delete(AUTH_CODES, digest))) throw invalidGrant()
    if (row.redirectUri !== input.redirectUri) throw invalidGrant()
    // RFC 7636 S256: the challenge is base64url of the verifier's SHA-256.
    if (base64Url(await sha256Bytes(input.codeVerifier)) !== row.codeChallenge) throw invalidGrant()
    const account = await this.accountRowOf(row.accountId)
    if (account === null) throw invalidGrant()
    const deviceId = newDeviceId(this.bytes)
    const device = {
      id: deviceId,
      accountId: row.accountId,
      name: deviceNameOf(input.deviceName),
      createdAt: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      expiresAt: now + REFRESH_TOKEN_TTL_SEC * 1000,
      revokedAt: null,
    }
    await this.store.insert(DEVICES, deviceId, JsonValueSchema.parse(device), row.accountId)
    const refreshToken = mintToken('refresh', this.bytes)
    await insertRefreshToken(this.store, await digestOf(refreshToken), deviceId, false)
    const accessToken = await this.mintAccessToken(row.accountId, deviceId, now)
    return {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SEC,
      refreshExpiresIn: REFRESH_TOKEN_TTL_SEC,
      account: toAccount(account),
    }
  }

  /**
   * The locked rotation step (specs/account「刷新令牌轮换」). A replaced
   * token presented again is a replay — the session (and every token it
   * issued) ends and the caller audits it — except within the grace window:
   * there the rotation's answer was probably lost on the wire and this is the
   * client's retry, which rotates again without revocation or audit. A
   * previous row without a replacement stamp is malformed and counts as a
   * replay. Refusing silently happens one step earlier: an inactive session
   * yields no audit line, so a replay followed by more replays leaves one
   * line, not several (E13).
   */
  private async rotate(refreshToken: string, now: number): Promise<RotateResult> {
    const row = await refreshTokenOf(this.store, await digestOf(refreshToken))
    if (row === null) throw invalidGrant()
    const device = await activeDevice(this.store, row.deviceId, now)
    if (device === null) throw invalidGrant()
    if (row.previous && (row.rotatedAt === null || now - row.rotatedAt > REFRESH_GRACE_MS)) {
      await revokeDevices(this.store, device.accountId, now, this.clock)
      return { kind: 'replayed', accountId: device.accountId }
    }
    const account = await this.accountRowOf(device.accountId)
    if (account === null) throw invalidGrant()
    // Whichever token is current is the one this rotation replaces; its row
    // carries the moment, anchoring its own grace window. A previous row (the
    // grace retry itself) keeps its original stamp.
    for (const doc of await this.store.find(REFRESH_TOKENS, device.id)) {
      const current = RefreshTokenRowSchema.safeParse(doc.value)
      if (current.success && !current.data.previous) {
        await this.store.put(REFRESH_TOKENS, doc.key, JsonValueSchema.parse({ deviceId: device.id, previous: true, rotatedAt: now }), device.id)
      }
    }
    const fresh = mintToken('refresh', this.bytes)
    await insertRefreshToken(this.store, await digestOf(fresh), device.id, false)
    // The outstanding access tokens retire with the rotation: the client only
    // ever holds the token pair of the latest answer.
    for (const doc of await this.store.find(ACCESS_TOKENS, device.id)) await this.store.delete(ACCESS_TOKENS, doc.key)
    const accessToken = await this.mintAccessToken(device.accountId, device.id, now)
    // The session rides the fresh refresh token: 30 days from now, not from
    // the day it was opened (R9「每次刷新顺延」).
    await this.store.put(
      DEVICES,
      device.id,
      JsonValueSchema.parse({ ...device, expiresAt: now + REFRESH_TOKEN_TTL_SEC * 1000, lastSeenAt: new Date(now).toISOString() }),
      device.accountId,
    )
    return {
      kind: 'issued',
      set: {
        accessToken,
        refreshToken: fresh,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
        refreshExpiresIn: REFRESH_TOKEN_TTL_SEC,
        account: toAccount(account),
      },
    }
  }

  /** Mints and stores one 30-minute access token bound to the device session. */
  private async mintAccessToken(accountId: string, deviceId: string, now: number): Promise<string> {
    const accessToken = mintToken('access', this.bytes)
    const row = { accountId, deviceId, expiresAt: now + ACCESS_TOKEN_TTL_SEC * 1000 }
    await this.store.insert(ACCESS_TOKENS, await digestOf(accessToken), JsonValueSchema.parse(row), deviceId)
    return accessToken
  }

  /** The stored account behind an id (accounts are keyed by email, indexed by id), or `null`. */
  private async accountRowOf(accountId: string): Promise<AccountRow | null> {
    for (const doc of await this.store.find(ACCOUNTS, accountId)) {
      const parsed = AccountRowSchema.safeParse(doc.value)
      if (parsed.success) return parsed.data
    }
    return null
  }
}
