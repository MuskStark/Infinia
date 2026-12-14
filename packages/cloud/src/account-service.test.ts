import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { AccountService, type AccountServiceOptions } from './account-service.js'
import { AuditLog } from './audit.js'
import { CloudError, isCloudError } from './errors.js'
import { createMutex } from './mutex.js'
import { CLOUD_RATE_POLICIES, RateLimiter } from './rate-limiter.js'
import { AccountRowSchema, ACCOUNTS, readRow } from './rows.js'
import { FakeCloudStore, FakeMailer, FakePasswordHasher, ScriptedBytes } from './testing.js'

const IP = '203.0.113.7'

class CountingHasher extends FakePasswordHasher {
  /** Times `verify` calls: the unknown-email path must run one too (R21). */
  verifications = 0

  override async verify(password: string, stored: string): Promise<boolean> {
    this.verifications += 1
    return super.verify(password, stored)
  }
}

/** Fresh ports and a service over them; every test starts from zero. */
function harness(): {
  service: AccountService
  store: FakeCloudStore
  hasher: CountingHasher
  mailer: FakeMailer
  bytes: ScriptedBytes
  clock: FakeClock
  limiter: RateLimiter
  audit: AuditLog
} {
  const store = new FakeCloudStore()
  const hasher = new CountingHasher()
  const mailer = new FakeMailer()
  const bytes = new ScriptedBytes()
  const clock = new FakeClock(1_765_000_000_000)
  const limiter = new RateLimiter({ ...CLOUD_RATE_POLICIES }, clock)
  const audit = new AuditLog(store, clock)
  const options: AccountServiceOptions = {
    store,
    hasher,
    mailer,
    bytes,
    limiter,
    audit,
    clock,
    mutex: createMutex(),
    publicUrl: 'https://infinia.app',
  }
  return { service: new AccountService(options), store, hasher, mailer, bytes, clock, limiter, audit }
}

/** The `CloudError` a refused call raised, failing the test when none did. */
async function errorOf(call: Promise<unknown>): Promise<CloudError> {
  try {
    await call
  } catch (error) {
    if (isCloudError(error)) return error
    throw error
  }
  throw new Error('expected the call to be refused')
}

describe('sign-up (E1–E3)', () => {
  it('E1 registers a normalised account and opens a portal session; unconfigured mail marks it verified', async () => {
    const { service, store, mailer, audit } = harness()
    mailer.configured = false
    const result = await service.signUp({
      body: { email: ' Me@Example.com ', password: 'correct horse', displayName: 'Me' },
      ip: IP,
    })
    expect(result.account).toEqual({
      id: expect.stringMatching(/^acc_[0-9a-f]{12}$/),
      email: 'me@example.com',
      displayName: 'Me',
      avatarUrl: null,
      emailVerified: true,
      isPublisher: false,
      createdAt: expect.any(String),
    })
    expect(result.portalToken).toMatch(/^ps_[A-Za-z0-9_-]{43}$/)
    expect(await service.sessionAccount(result.portalToken)).toEqual(result.account)
    // No plaintext password at rest, and the stored hash is not the password.
    const serialized = JSON.stringify(await store.list('accounts'))
    expect(serialized).not.toContain('correct horse')
    expect(serialized).toContain('passwordHash')
    expect((await audit.recent(5)).map((line) => line.action)).toEqual(['sign_up'])
  })

  it('E2 refuses a duplicate email with EMAIL_CONFLICT and leaves the original untouched', async () => {
    const { service } = harness()
    const first = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const error = await errorOf(
      service.signUp({ body: { email: 'me@example.com', password: 'another pass' }, ip: IP }),
    )
    expect(error.code).toBe('EMAIL_CONFLICT')
    expect(error.status).toBe(409)
    const again = await service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(again.account.id).toBe(first.account.id)
  })

  it('E3 rejects invalid bodies with the first offending path and stores nothing', async () => {
    const { service, store } = harness()
    const cases: Array<[unknown, string]> = [
      [{ email: 'not-an-email', password: 'correct horse' }, 'email'],
      [{ email: 'a@b.co', password: 'short' }, 'password'],
      [{ email: 'a@b.co', password: 'a@b.co' }, 'password'],
      [{ email: 'a@b.co', password: 'correct horse', role: 'admin' }, 'role'],
    ]
    for (const [body, path] of cases) {
      const error = await errorOf(service.signUp({ body, ip: IP }))
      expect(error.code).toBe('INVALID_BODY')
      expect(error.details?.path).toBe(path)
    }
    expect(await store.list('accounts')).toEqual([])
  })

  it('defaults the display name to the local part, truncated to 32 characters (R2)', async () => {
    const { service } = harness()
    const result = await service.signUp({ body: { email: `${'a'.repeat(40)}@example.com`, password: 'correct horse' }, ip: IP })
    expect(result.account.displayName).toBe('a'.repeat(32))
  })

  it('throttles the eleventh sign-up of the hour from one address (R4)', async () => {
    const { service } = harness()
    for (let index = 0; index < 10; index += 1) {
      await service.signUp({ body: { email: `user${index}@example.com`, password: 'correct horse' }, ip: IP })
    }
    const error = await errorOf(service.signUp({ body: { email: 'extra@example.com', password: 'correct horse' }, ip: IP }))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.status).toBe(429)
    expect(error.retryAfterSec).toBeGreaterThan(0)
  })
})

describe('sign-in and sign-out (E4–E6)', () => {
  it('E4 signs in, resolves the session and signs out', async () => {
    const { service, audit } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(up.account.displayName).toBe('me')
    const signed = await service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(signed.account).toEqual(up.account)
    expect(signed.portalToken).not.toBe(up.portalToken)
    expect(await service.sessionAccount(signed.portalToken)).toEqual(signed.account)
    await service.signOut(signed.portalToken)
    expect(await service.sessionAccount(signed.portalToken)).toBeNull()
    // An unknown or absent token is not an error anywhere.
    expect(await service.sessionAccount(null)).toBeNull()
    await service.signOut(null)
    expect((await audit.recent(10)).some((line) => line.action === 'sign_out')).toBe(true)
  })

  it('E5 answers INVALID_CREDENTIALS identically for a wrong password and an unknown email', async () => {
    const { service, audit } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const wrong = await errorOf(service.signIn({ body: { email: 'me@example.com', password: 'wrong-pass' }, ip: IP }))
    const unknown = await errorOf(service.signIn({ body: { email: 'nobody@example.com', password: 'whatever123' }, ip: IP }))
    expect(wrong.code).toBe('INVALID_CREDENTIALS')
    expect(unknown.code).toBe('INVALID_CREDENTIALS')
    expect(wrong.status).toBe(unknown.status)
    expect(await service.sessionAccount(up.portalToken)).not.toBeNull()
    const failed = (await audit.recent(10)).filter((line) => line.action === 'sign_in_failed')
    expect(failed.map((line) => line.accountId).sort()).toEqual([expect.any(String), null])
  })

  it('E6 throttles the (address, email) pair after five failures, before checking the password', async () => {
    const { service, hasher, limiter } = harness()
    await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const error = await errorOf(service.signIn({ body: { email: 'me@example.com', password: 'wrong-pass' }, ip: IP }))
      expect(error.code).toBe('INVALID_CREDENTIALS')
    }
    // The fifth failure just filled the window: the peek now refuses the pair.
    expect(limiter.peek('signInFailure', `${IP}|me@example.com`).allowed).toBe(false)
    const before = hasher.verifications
    const sixth = await errorOf(service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP }))
    expect(sixth.code).toBe('RATE_LIMITED')
    expect(sixth.retryAfterSec).toBeGreaterThan(0)
    expect(hasher.verifications).toBe(before)
  })

  it('runs one hash verification for an unknown email too, so the timing does not tell (R21)', async () => {
    const { service, hasher } = harness()
    const error = await errorOf(service.signIn({ body: { email: 'nobody@example.com', password: 'whatever123' }, ip: IP }))
    expect(error.code).toBe('INVALID_CREDENTIALS')
    expect(hasher.verifications).toBe(1)
  })
})

describe('secrecy of the password hash', () => {
  it('never lets the stored hash reach an answer or another collection (R1)', async () => {
    const { service, store } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const row = await readRow(store, ACCOUNTS, 'me@example.com', AccountRowSchema)
    if (row === null) throw new Error('the account row is missing')
    const signed = await service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    for (const answer of [up.account, signed.account]) {
      expect(JSON.stringify(answer)).not.toContain(row.passwordHash)
      expect(Object.keys(answer)).not.toContain('passwordHash')
    }
    expect(JSON.stringify(await store.list('portalSessions'))).not.toContain(row.passwordHash)
  })
})
