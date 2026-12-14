import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { type AccountServiceOptions, AccountService } from './account-service.js'
import { AuditLog } from './audit.js'
import { CloudError, isCloudError } from './errors.js'
import { createMutex } from './mutex.js'
import { CLOUD_RATE_POLICIES, RateLimiter } from './rate-limiter.js'
import { AccountRowSchema, ACCOUNTS, DEVICES, DeviceRowSchema, readRow } from './rows.js'
import { FakeCloudStore, FakeMailer, FakePasswordHasher, ScriptedBytes } from './testing.js'

const IP = '203.0.113.7'
const DAY = 24 * 60 * 60 * 1000

function harness(): {
  service: AccountService
  store: FakeCloudStore
  hasher: FakePasswordHasher
  mailer: FakeMailer
  bytes: ScriptedBytes
  clock: FakeClock
  limiter: RateLimiter
  audit: AuditLog
} {
  const store = new FakeCloudStore()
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

/** Plants a device session row the way the OAuth exchange would have. */
function seedDevice(store: FakeCloudStore, accountId: string, id: string, createdAtIso: string, expiresAt: number): void {
  store.seed(
    DEVICES,
    id,
    { id, accountId, name: 'Infinia', createdAt: createdAtIso, lastSeenAt: createdAtIso, expiresAt, revokedAt: null },
    accountId,
  )
}

async function deviceRowOf(store: FakeCloudStore, id: string) {
  return readRow(store, DEVICES, id, DeviceRowSchema)
}

describe('profile (R2)', () => {
  it('updates the profile and stores an empty avatar as null', async () => {
    const { service } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const renamed = await service.updateAccount({
      sessionToken: up.portalToken,
      body: { displayName: '  New Name  ', avatarUrl: '' },
    })
    expect(renamed.displayName).toBe('New Name')
    expect(renamed.avatarUrl).toBeNull()
    const withAvatar = await service.updateAccount({
      sessionToken: up.portalToken,
      body: { avatarUrl: 'https://example.com/me.png' },
    })
    expect(withAvatar.avatarUrl).toBe('https://example.com/me.png')
    expect(withAvatar.displayName).toBe('New Name')
  })

  it('rejects invalid bodies with the offending path and dead sessions with UNAUTHORIZED', async () => {
    const { service } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const emptyName = await errorOf(service.updateAccount({ sessionToken: up.portalToken, body: { displayName: '' } }))
    expect(emptyName.code).toBe('INVALID_BODY')
    expect(emptyName.details?.path).toBe('displayName')
    const badUrl = await errorOf(service.updateAccount({ sessionToken: up.portalToken, body: { avatarUrl: 'http://x' } }))
    expect(badUrl.code).toBe('INVALID_BODY')
    expect(badUrl.details?.path).toBe('avatarUrl')
    const extra = await errorOf(service.updateAccount({ sessionToken: up.portalToken, body: { email: 'x@y.co' } }))
    expect(extra.code).toBe('INVALID_BODY')
    expect(extra.details?.path).toBe('email')
    const dead = await errorOf(service.updateAccount({ sessionToken: null, body: {} }))
    expect(dead.code).toBe('UNAUTHORIZED')
  })
})

describe('publisher enrolment (R12)', () => {
  it('requires a verified email, is idempotent and audits the first enrolment only', async () => {
    const { service, mailer, audit } = harness()
    const up = await service.signUp({ body: { email: 'a@b.co', password: 'correct horse' }, ip: IP })
    const unverified = await errorOf(service.enrolPublisher(up.portalToken))
    expect(unverified.code).toBe('UNPROCESSABLE_EMAIL_UNVERIFIED')
    await service.requestVerification(up.portalToken)
    const token = /token=(evt_[A-Za-z0-9_-]{43})/.exec(mailer.sent[0]!.text)?.[1]
    if (token === undefined) throw new Error('no token in the mail')
    await service.confirmVerification({ token })
    const enrolled = await service.enrolPublisher(up.portalToken)
    expect(enrolled.isPublisher).toBe(true)
    const again = await service.enrolPublisher(up.portalToken)
    expect(again.isPublisher).toBe(true)
    const lines = await audit.recent(20)
    expect(lines.filter((line) => line.action === 'publisher_enrolled')).toHaveLength(1)
  })
})

describe('devices (R10)', () => {
  it('lists live device sessions oldest first and never marks one current', async () => {
    const { service, store, clock } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const now = clock.now()
    seedDevice(store, up.account.id, 'ses_000000000002', new Date(now + 1).toISOString(), now + 30 * DAY)
    seedDevice(store, up.account.id, 'ses_000000000001', new Date(now).toISOString(), now + 30 * DAY)
    seedDevice(store, up.account.id, 'ses_000000000003', new Date(now + 2).toISOString(), now - 1)
    seedDevice(store, 'acc_000000000009', 'ses_000000000004', new Date(now).toISOString(), now + 30 * DAY)
    const devices = await service.listDevices(up.portalToken)
    expect(devices.map((device) => device.id)).toEqual(['ses_000000000001', 'ses_000000000002'])
    expect(devices.every((device) => device.current === false)).toBe(true)
    const stranger = await errorOf(service.listDevices(null))
    expect(stranger.code).toBe('UNAUTHORIZED')
  })

  it('revokes a device once, ignores repeats and refuses foreign or unknown ids', async () => {
    const { service, store, clock, audit } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const now = clock.now()
    seedDevice(store, up.account.id, 'ses_000000000001', new Date(now).toISOString(), now + 30 * DAY)
    seedDevice(store, 'acc_000000000009', 'ses_000000000002', new Date(now).toISOString(), now + 30 * DAY)
    await service.revokeDevice({ sessionToken: up.portalToken, deviceId: 'ses_000000000001' })
    const row = await deviceRowOf(store, 'ses_000000000001')
    expect(row?.revokedAt).not.toBeNull()
    await service.revokeDevice({ sessionToken: up.portalToken, deviceId: 'ses_000000000001' })
    const foreign = await errorOf(service.revokeDevice({ sessionToken: up.portalToken, deviceId: 'ses_000000000002' }))
    const unknown = await errorOf(service.revokeDevice({ sessionToken: up.portalToken, deviceId: 'ses_000000000003' }))
    expect(foreign.code).toBe('DEVICE_NOT_FOUND')
    expect(unknown.code).toBe('DEVICE_NOT_FOUND')
    expect((await audit.recent(20)).filter((line) => line.action === 'device_revoked')).toHaveLength(1)
  })
})

describe('password change (R11)', () => {
  it('keeps only the current portal session and revokes every device session', async () => {
    const { service, store, clock, audit } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const elsewhere = await service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: '198.51.100.1' })
    seedDevice(store, up.account.id, 'ses_000000000001', new Date(clock.now()).toISOString(), clock.now() + 30 * DAY)
    const wrongCurrent = await errorOf(
      service.changePassword({ sessionToken: up.portalToken, body: { currentPassword: 'wrong-pass', newPassword: 'a fresh pass' } }),
    )
    const sameAsEmail = await errorOf(
      service.changePassword({ sessionToken: up.portalToken, body: { currentPassword: 'correct horse', newPassword: 'me@example.com' } }),
    )
    expect(wrongCurrent.code).toBe('INVALID_CREDENTIALS')
    expect(sameAsEmail.code).toBe('INVALID_PASSWORD')
    await service.changePassword({
      sessionToken: up.portalToken,
      body: { currentPassword: 'correct horse', newPassword: 'a fresh pass' },
    })
    // The current portal session survives; every other one is gone.
    expect(await service.sessionAccount(up.portalToken)).not.toBeNull()
    expect(await service.sessionAccount(elsewhere.portalToken)).toBeNull()
    const device = await deviceRowOf(store, 'ses_000000000001')
    expect(device?.revokedAt).not.toBeNull()
    const old = await errorOf(service.signIn({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP }))
    expect(old.code).toBe('INVALID_CREDENTIALS')
    expect((await audit.recent(20)).some((line) => line.action === 'password_changed')).toBe(true)
  })
})

describe('E22 portal session expiry', () => {
  it('E22 refuses requireSession and hides sessionAccount after 14 days', async () => {
    const { service, clock } = harness()
    const up = await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    expect(await service.sessionAccount(up.portalToken)).not.toBeNull()
    clock.advance(14 * DAY + 1)
    const expired = await errorOf(service.requireSession(up.portalToken))
    expect(expired.code).toBe('UNAUTHORIZED')
    expect(expired.status).toBe(401)
    expect(await service.sessionAccount(up.portalToken)).toBeNull()
    const missing = await errorOf(service.requireSession(null))
    expect(missing.code).toBe('UNAUTHORIZED')
  })
})

describe('setAdmin (command line)', () => {
  it('flips the admin role on the row and returns the public account without it', async () => {
    const { service, store } = harness()
    await service.signUp({ body: { email: 'me@example.com', password: 'correct horse' }, ip: IP })
    const unknown = await errorOf(service.setAdmin('nobody@example.com', true))
    expect(unknown.code).toBe('ACCOUNT_NOT_FOUND')
    // The lookup normalises the email the same way sign-up did.
    const admin = await service.setAdmin('  ME@Example.com ', true)
    expect('isAdmin' in admin).toBe(false)
    const row = await readRow(store, ACCOUNTS, 'me@example.com', AccountRowSchema)
    expect(row?.isAdmin).toBe(true)
    const revoked = await service.setAdmin('me@example.com', false)
    expect('isAdmin' in revoked).toBe(false)
    const after = await readRow(store, ACCOUNTS, 'me@example.com', AccountRowSchema)
    expect(after?.isAdmin).toBe(false)
  })
})
