import { type CloudDoc, FakeClock, type JsonValue } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import {
  RESET_TOKEN_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
  type AccountServiceOptions,
  AccountService,
} from './account-service.js'
import { AuditLog } from './audit.js'
import { CloudError, isCloudError } from './errors.js'
import { createMutex } from './mutex.js'
import { CLOUD_RATE_POLICIES, RateLimiter } from './rate-limiter.js'
import { EMAIL_TOKENS } from './rows.js'
import { FakeCloudStore, FakeMailer, FakePasswordHasher, ScriptedBytes } from './testing.js'

const IP = '203.0.113.7'

function harness(store: FakeCloudStore = new FakeCloudStore()): {
  service: AccountService
  store: FakeCloudStore
  hasher: FakePasswordHasher
  mailer: FakeMailer
  bytes: ScriptedBytes
  clock: FakeClock
  limiter: RateLimiter
  audit: AuditLog
} {
  const hasher = new FakePasswordHasher()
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

async function errorOf(call: Promise<unknown>): Promise<CloudError> {
  try {
    await call
  } catch (error) {
    if (isCloudError(error)) return error
    throw error
  }
  throw new Error('expected the call to be refused')
}

/** The one-time token a mail body carries (specs/account R13). */
function tokenIn(text: string): string {
  const token = /token=(evt_[A-Za-z0-9_-]{43})/.exec(text)?.[1]
  if (token === undefined) throw new Error('no token found in the mail body')
  return token
}

describe('email verification (E7, E8)', () => {
  it('E7 sends a bilingual mail, confirms once and refuses the replay', async () => {
    const { service, mailer, audit } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    expect(up.account.emailVerified).toBe(false)
    await service.requestVerification(up.portalToken)
    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]!
    expect(mail.to).toBe('a@b.co')
    expect(mail.subject).toBe('验证你的 Infinia 邮箱')
    expect(mail.text).toContain('/auth/verify?token=evt_')
    expect(mail.html).toContain('/auth/verify?token=evt_')
    expect(mail.text).toContain('verify your email')
    const token = tokenIn(mail.text)
    const confirmed = await service.confirmVerification({ token })
    expect(confirmed.emailVerified).toBe(true)
    const replay = await errorOf(service.confirmVerification({ token }))
    expect(replay.code).toBe('INVALID_TOKEN')
    expect((await audit.recent(5)).some((line) => line.action === 'email_verified')).toBe(true)
  })

  it('revokes the earlier verification token when a new one is requested', async () => {
    const { service, mailer } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await service.requestVerification(up.portalToken)
    const first = tokenIn(mailer.sent[0]!.text)
    await service.requestVerification(up.portalToken)
    const second = tokenIn(mailer.sent[1]!.text)
    expect(first).not.toBe(second)
    const stale = await errorOf(service.confirmVerification({ token: first }))
    expect(stale.code).toBe('INVALID_TOKEN')
    const confirmed = await service.confirmVerification({ token: second })
    expect(confirmed.emailVerified).toBe(true)
  })

  it('expires the verification token after 24 hours (R9)', async () => {
    const { service, mailer, clock } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await service.requestVerification(up.portalToken)
    const token = tokenIn(mailer.sent[0]!.text)
    clock.advance(VERIFY_TOKEN_TTL_MS + 1)
    const error = await errorOf(service.confirmVerification({ token }))
    expect(error.code).toBe('INVALID_TOKEN')
  })

  it('refuses a reset token at the verification route (wrong kind, R9)', async () => {
    const { service, mailer } = harness()
    await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await service.requestReset({ body: { email: 'a@b.co' }, ip: IP })
    const token = tokenIn(mailer.sent[0]!.text)
    const error = await errorOf(service.confirmVerification({ token }))
    expect(error.code).toBe('INVALID_TOKEN')
  })

  it('undoes the stored token and reports UPSTREAM_MAIL_FAILED when sending fails', async () => {
    const { service, store, mailer } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    mailer.failWith = new Error('smtp refused')
    const error = await errorOf(service.requestVerification(up.portalToken))
    expect(error.code).toBe('UPSTREAM_MAIL_FAILED')
    expect(await store.list(EMAIL_TOKENS)).toEqual([])
    mailer.failWith = undefined
    await service.requestVerification(up.portalToken)
    expect(mailer.sent).toHaveLength(1)
  })

  it('E8 refuses verification and reset when no mail service is configured', async () => {
    const { service, mailer } = harness()
    mailer.configured = false
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    expect(up.account.emailVerified).toBe(true)
    const verification = await errorOf(service.requestVerification(up.portalToken))
    const reset = await errorOf(service.requestReset({ body: { email: 'a@b.co' }, ip: IP }))
    expect(verification.code).toBe('UNPROCESSABLE_MAIL_UNCONFIGURED')
    expect(reset.code).toBe('UNPROCESSABLE_MAIL_UNCONFIGURED')
    expect(mailer.sent).toHaveLength(0)
  })
})

describe('auto-verify without mail (〔2026-12-13 补 · 代码审查〕, specs/account R13 补)', () => {
  function harnessWith(autoVerifyWithoutMail: boolean) {
    const rig = { store: new FakeCloudStore(), hasher: new FakePasswordHasher(), mailer: new FakeMailer(), bytes: new ScriptedBytes(), clock: new FakeClock(1_765_000_000_000), limiter: new RateLimiter({ ...CLOUD_RATE_POLICIES }, new FakeClock(1_765_000_000_000)), audit: new AuditLog(new FakeCloudStore(), new FakeClock(1_765_000_000_000)) }
    rig.mailer.configured = false
    const options: AccountServiceOptions = {
      store: rig.store,
      hasher: rig.hasher,
      mailer: rig.mailer,
      bytes: rig.bytes,
      limiter: rig.limiter,
      audit: rig.audit,
      clock: rig.clock,
      mutex: createMutex(),
      publicUrl: 'https://infinia.app',
      ...(autoVerifyWithoutMail ? {} : { autoVerifyWithoutMail: false }),
    }
    return { ...rig, service: new AccountService(options) }
  }

  it('keeps the E8 behaviour by default: sign-up auto-verifies without mail', async () => {
    const { service } = harnessWith(true)
    const { account } = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(account.emailVerified).toBe(true)
  })

  it('with autoVerifyWithoutMail:false sign-up stays unverified and publisher enrolment stays closed', async () => {
    const { service } = harnessWith(false)
    const signed = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(signed.account.emailVerified).toBe(false)
    const refused = await errorOf(service.enrolPublisher(signed.portalToken))
    expect(refused.code).toBe('UNPROCESSABLE_EMAIL_UNVERIFIED')
    // Nothing about the mail flow changes: it still reports unconfigured.
    const verify = await errorOf(service.requestVerification(signed.portalToken))
    expect(verify.code).toBe('UNPROCESSABLE_MAIL_UNCONFIGURED')
  })
})

describe('password reset (E9)', () => {
  it('E9 resets the password, voids every session and device, and hides unknown accounts', async () => {
    const { service, store, mailer, audit, clock } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    // The account has one device session (an app signed in through /authorize).
    const at = new Date(clock.now()).toISOString()
    store.seed(
      'devices',
      'ses_000000000001',
      {
        id: 'ses_000000000001',
        accountId: up.account.id,
        name: 'Infinia',
        createdAt: at,
        lastSeenAt: at,
        expiresAt: clock.now() + 30 * 24 * 60 * 60 * 1000,
        revokedAt: null,
      },
      up.account.id,
    )
    await service.requestReset({ body: { email: 'a@b.co' }, ip: IP })
    expect(mailer.sent).toHaveLength(1)
    const mail = mailer.sent[0]!
    expect(mail.subject).toBe('重置你的 Infinia 密码')
    expect(mail.text).toContain('/auth/reset?token=evt_')
    expect(mail.html).toContain('/auth/reset?token=evt_')
    const token = tokenIn(mail.text)
    await service.confirmReset({ token, password: 'a fresh pass' })
    // The old password is dead, the portal session is gone, the device list is empty.
    const old = await errorOf(service.signIn({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP }))
    expect(old.code).toBe('INVALID_CREDENTIALS')
    expect(await service.sessionAccount(up.portalToken)).toBeNull()
    const fresh = await service.signIn({ body: { email: 'a@b.co', password: 'a fresh pass' }, ip: IP })
    expect(fresh.account.id).toBe(up.account.id)
    expect(await service.listDevices(fresh.portalToken)).toEqual([])
    // An unknown email gets the same silent answer and no mail.
    await service.requestReset({ body: { email: 'nobody@example.com' }, ip: IP })
    expect(mailer.sent).toHaveLength(1)
    const actions = (await audit.recent(10)).map((line) => line.action)
    expect(actions).toContain('password_reset_requested')
    expect(actions).toContain('password_reset')
  })

  it('expires the reset token after 30 minutes (R9)', async () => {
    const { service, mailer, clock } = harness()
    await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await service.requestReset({ body: { email: 'a@b.co' }, ip: IP })
    const token = tokenIn(mailer.sent[0]!.text)
    clock.advance(RESET_TOKEN_TTL_MS + 1)
    const error = await errorOf(service.confirmReset({ token, password: 'a fresh pass' }))
    expect(error.code).toBe('INVALID_TOKEN')
  })

  it('refuses a new password equal to the email with INVALID_PASSWORD (R1)', async () => {
    const { service, mailer } = harness()
    // The email must itself pass the password length rule, so it has to be long.
    await service.signUp({ body: { email: 'longer.name@example.com', password: 'correct horse' }, ip: IP })
    await service.requestReset({ body: { email: 'longer.name@example.com' }, ip: IP })
    const token = tokenIn(mailer.sent[0]!.text)
    const error = await errorOf(service.confirmReset({ token, password: 'longer.name@example.com' }))
    expect(error.code).toBe('INVALID_PASSWORD')
    // Nothing changed: the old password still signs in.
    const unchanged = await service.signIn({ body: { email: 'longer.name@example.com', password: 'correct horse' }, ip: IP })
    expect(unchanged.account.email).toBe('longer.name@example.com')
  })

  it('rejects an unknown or malformed token with INVALID_TOKEN and bodies with INVALID_BODY', async () => {
    const { service } = harness()
    const unknown = await errorOf(
      service.confirmReset({ token: 'evt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', password: 'a fresh pass' }),
    )
    expect(unknown.code).toBe('INVALID_TOKEN')
    const malformed = await errorOf(service.confirmReset({ token: 'not-a-token', password: 'a fresh pass' }))
    expect(malformed.code).toBe('INVALID_BODY')
    expect(malformed.details?.path).toBe('token')
    const bodyless = await errorOf(service.confirmVerification({ token: 'also-wrong' }))
    expect(bodyless.code).toBe('INVALID_BODY')
  })

  it('throttles reset requests like the other account mail (R4)', async () => {
    const { service, mailer } = harness()
    // The sign-up spends another address's budget so the count below is pure resets.
    await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: '198.51.100.1' })
    for (let index = 0; index < 10; index += 1) {
      await service.requestReset({ body: { email: 'a@b.co' }, ip: IP })
    }
    expect(mailer.sent).toHaveLength(10)
    const error = await errorOf(service.requestReset({ body: { email: 'a@b.co' }, ip: IP }))
    expect(error.code).toBe('RATE_LIMITED')
    expect(error.retryAfterSec).toBeGreaterThan(0)
    expect(mailer.sent).toHaveLength(10)
  })
})

describe('mail-token issuance serialization (〔2026-12-29 补 · 安全审查〕, specs/account R9 补)', () => {
  /**
   * A `FakeCloudStore` whose `find`/`insert` always wait a macrotask first,
   * so two concurrent issuances genuinely interleave — the race the process
   * mutex must close (a store that resolves in place would hide it).
   */
  class YieldingStore extends FakeCloudStore {
    private static tick(): Promise<void> {
      return new Promise((resolve) => setTimeout(resolve, 0))
    }

    override async find(collection: string, index: string): Promise<CloudDoc[]> {
      await YieldingStore.tick()
      return super.find(collection, index)
    }

    override async insert(collection: string, key: string, value: JsonValue, index?: string): Promise<boolean> {
      await YieldingStore.tick()
      return super.insert(collection, key, value, index)
    }
  }

  it('two concurrent reset requests leave exactly one live reset token', async () => {
    const { service, store } = harness(new YieldingStore())
    await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await Promise.all([
      service.requestReset({ body: { email: 'a@b.co' }, ip: IP }),
      service.requestReset({ body: { email: 'a@b.co' }, ip: IP }),
    ])
    const rows = await store.list(EMAIL_TOKENS)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.value).toMatchObject({ kind: 'reset' })
  })

  it('two concurrent verification requests leave exactly one live verify token', async () => {
    const { service, store } = harness(new YieldingStore())
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    await Promise.all([
      service.requestVerification(up.portalToken),
      service.requestVerification(up.portalToken),
    ])
    const rows = await store.list(EMAIL_TOKENS)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.value).toMatchObject({ kind: 'verify' })
  })
})

describe('budget before parse (〔2026-12-29 补 · 安全审查〕, specs/account R4 补)', () => {
  const BUDGET_IP = '192.0.2.9'

  it('an invalid sign-in body still charges the per-address budget', async () => {
    const { service } = harness()
    for (let index = 0; index < 30; index += 1) {
      const error = await errorOf(service.signIn({ body: { email: 'not-an-email' }, ip: BUDGET_IP }))
      expect(error.code).toBe('INVALID_BODY')
    }
    // The window is exhausted by the malformed bodies alone.
    const throttled = await errorOf(
      service.signIn({ body: { email: 'a@b.co', password: 'correct horse' }, ip: BUDGET_IP }),
    )
    expect(throttled.code).toBe('RATE_LIMITED')
  })

  it('reset requests charge the budget before parsing and without a configured mailer', async () => {
    const { service, mailer } = harness()
    mailer.configured = false
    for (let index = 0; index < 10; index += 1) {
      const error = await errorOf(service.requestReset({ body: { email: 'not-an-email' }, ip: BUDGET_IP }))
      expect(error.code).toBe('INVALID_BODY')
    }
    // Even with the mailer back, the hour is spent: the unconfigured phase charged.
    mailer.configured = true
    const throttled = await errorOf(service.requestReset({ body: { email: 'a@b.co' }, ip: BUDGET_IP }))
    expect(throttled.code).toBe('RATE_LIMITED')
  })
})
