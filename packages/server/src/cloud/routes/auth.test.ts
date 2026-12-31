import { ACCOUNTS } from '@infinia/v2-cloud'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CLOUD_PUBLIC_URL,
  cloudHarness,
  exchangeAuthorization,
  leaksToken,
  type CloudHarness,
  portalCookieOf,
} from './helpers.js'

/**
 * The cloud auth / account routes over the real services (card R10.15;
 * specs/account E1–E9, E21, E22). Every case drives the app with `inject`,
 * the way the composition root deploys it.
 */

const ORIGIN = { origin: CLOUD_PUBLIC_URL }

function cookieHeader(value: string): Record<string, string> {
  return { cookie: `infinia_portal=${value}`, ...ORIGIN }
}

async function signUp(harness: CloudHarness, body: Record<string, unknown>): Promise<string> {
  const response = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-up', payload: body })
  expect(response.statusCode).toBe(201)
  const cookie = portalCookieOf(response)
  expect(cookie).toMatch(/^ps_/)
  return cookie
}

async function signIn(harness: CloudHarness, email: string, password: string): Promise<string> {
  const response = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', payload: { email, password } })
  expect(response.statusCode).toBe(200)
  const cookie = portalCookieOf(response)
  expect(cookie).toMatch(/^ps_/)
  return cookie
}

let harness: CloudHarness
beforeEach(() => {
  harness = cloudHarness({ mailConfigured: false })
})
afterEach(() => harness.close())

describe('sign-up and sign-in (S-24 E1–E6)', () => {
  it('E1 registers the account, auto-verified without mail, and opens the portal cookie', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-up',
      payload: { email: ' Me@Example.com ', password: 'correct horse', displayName: 'Me' },
    })
    expect(response.statusCode).toBe(201)
    const account = response.json()
    expect(account).toMatchObject({
      email: 'me@example.com',
      displayName: 'Me',
      avatarUrl: null,
      emailVerified: true,
      isPublisher: false,
    })
    expect(String(account.id)).toMatch(/^acc_[0-9a-f]{12}$/)
    expect(String(account.createdAt)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    const setCookie = response.headers['set-cookie']
    const cookie = Array.isArray(setCookie) ? setCookie.join('\n') : setCookie ?? ''
    expect(cookie).toContain('infinia_portal=ps_')
    expect(cookie).toContain('HttpOnly; SameSite=Lax; Path=/; Max-Age=1209600')
    expect(leaksToken(response.body)).toBe(false)
    const row = await harness.store.get(ACCOUNTS, 'me@example.com')
    expect(row).not.toBeNull()
    const stored = JSON.stringify(row)
    expect(stored).not.toContain('correct horse')
    expect((row as { passwordHash: string }).passwordHash).toMatch(/^fake\$/)
  })

  it('E2 refuses a taken email and leaves the original account alone', async () => {
    await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    const second = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-up',
      payload: { email: 'me@example.com', password: 'another pass' },
    })
    expect(second.statusCode).toBe(409)
    expect(second.json().error.code).toBe('EMAIL_CONFLICT')
    expect(harness.store.keysOf(ACCOUNTS)).toEqual(['me@example.com'])
  })

  it('E3 refuses malformed bodies naming the offending field', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ email: 'not-an-email', password: 'correct horse' }, 'email'],
      [{ email: 'a@b.co', password: 'short' }, 'password'],
      [{ email: 'a@b.co', password: 'a@b.co' }, 'password'],
      [{ email: 'a@b.co', password: 'correct horse', role: 'admin' }, 'role'],
    ]
    for (const [payload, path] of cases) {
      const response = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-up', payload })
      expect(response.statusCode).toBe(400)
      expect(response.json().error).toMatchObject({ code: 'INVALID_BODY', details: { path } })
    }
    expect(harness.store.keysOf(ACCOUNTS)).toEqual([])
  })

  it('E4 signs in, reads the session, signs out and reads it again', async () => {
    await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    const signedIn = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'me@example.com', password: 'correct horse' },
    })
    expect(signedIn.statusCode).toBe(200)
    expect(signedIn.json().email).toBe('me@example.com')
    expect(leaksToken(signedIn.body)).toBe(false)
    const cookie = portalCookieOf(signedIn)
    const session = await harness.app.inject({ url: '/api/v1/auth/session', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(session.json()).toMatchObject({ account: { email: 'me@example.com' } })
    const signedOut = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-out', headers: cookieHeader(cookie) })
    expect(signedOut.statusCode).toBe(204)
    expect(portalCookieOf(signedOut)).toBe('')
    const after = await harness.app.inject({ url: '/api/v1/auth/session', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(after.json()).toEqual({ account: null })
  })

  it('E5 answers the same INVALID_CREDENTIALS for a wrong password and an unknown email', async () => {
    await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    for (const payload of [
      { email: 'me@example.com', password: 'wrong pass' },
      { email: 'nobody@example.com', password: 'whatever ok' },
    ]) {
      const response = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-in', payload })
      expect(response.statusCode).toBe(400)
      expect(response.json().error.code).toBe('INVALID_CREDENTIALS')
      expect(response.headers['set-cookie']).toBeUndefined()
    }
  })

  it('E6 throttles the sixth sign-in even with the right password', async () => {
    await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await harness.app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        payload: { email: 'me@example.com', password: 'wrong pass' },
      })
      expect(failed.statusCode).toBe(400)
    }
    const sixth = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'me@example.com', password: 'correct horse' },
    })
    expect(sixth.statusCode).toBe(429)
    expect(sixth.json().error.code).toBe('RATE_LIMITED')
    expect(Number(sixth.headers['retry-after'])).toBeGreaterThan(0)
    expect(sixth.headers['set-cookie']).toBeUndefined()
  })
})

describe('mail tokens (S-24 E7–E9)', () => {
  beforeEach(() => {
    harness = cloudHarness({ mailConfigured: true })
  })

  function tokenFromMail(html: string, path: string): string {
    const match = new RegExp(`${path}\\?token=(evt_[A-Za-z0-9_-]+)`).exec(html)
    const token = match?.[1]
    if (token === undefined) throw new Error(`no token in ${html}`)
    return token
  }

  it('E7 mails a verification token and consumes it exactly once', async () => {
    const cookie = await signUp(harness, { email: 'a@b.co', password: 'correct horse' })
    const requested = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/verification/request', headers: cookieHeader(cookie) })
    expect(requested.statusCode).toBe(202)
    expect(requested.json()).toEqual({})
    const mail = harness.mailer.sent[0]
    expect(mail?.to).toBe('a@b.co')
    expect(mail?.html).toContain('/auth/verify?token=evt_')
    const token = tokenFromMail(mail?.html ?? '', '/auth/verify')
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/verification/confirm',
      payload: { token },
    })
    expect(confirmed.statusCode).toBe(200)
    expect(confirmed.json().emailVerified).toBe(true)
    const repeated = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/verification/confirm',
      payload: { token },
    })
    expect(repeated.statusCode).toBe(400)
    expect(repeated.json().error.code).toBe('INVALID_TOKEN')
  })

  it('E9 resets the password, voids the other sessions and stays silent about strangers', async () => {
    const cookie = await signUp(harness, { email: 'a@b.co', password: 'correct horse' })
    await exchangeAuthorization(harness, cookie)
    const requested = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/reset/request', payload: { email: 'a@b.co' } })
    expect(requested.statusCode).toBe(202)
    const token = tokenFromMail(harness.mailer.sent[0]?.html ?? '', '/auth/reset')
    const confirmed = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset/confirm',
      payload: { token, password: 'a fresh pass' },
    })
    expect(confirmed.statusCode).toBe(204)
    const oldPassword = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'a@b.co', password: 'correct horse' },
    })
    expect(oldPassword.statusCode).toBe(400)
    const newPassword = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'a@b.co', password: 'a fresh pass' },
    })
    expect(newPassword.statusCode).toBe(200)
    const devices = await harness.app.inject({
      url: '/api/v1/account/devices',
      headers: { cookie: `infinia_portal=${portalCookieOf(newPassword)}` },
    })
    expect(devices.json()).toEqual({ items: [], nextCursor: null })
    const stranger = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset/request',
      payload: { email: 'nobody@example.com' },
    })
    expect(stranger.statusCode).toBe(202)
    expect(harness.mailer.sent).toHaveLength(1)
  })
})

describe('while mail is unconfigured (S-24 E8)', () => {
  it('E8 keeps verification and reset closed', async () => {
    const cookie = await signUp(harness, { email: 'a@b.co', password: 'correct horse' })
    const verification = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/verification/request', headers: cookieHeader(cookie) })
    expect(verification.statusCode).toBe(422)
    expect(verification.json().error.code).toBe('UNPROCESSABLE_MAIL_UNCONFIGURED')
    const reset = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset/request',
      payload: { email: 'a@b.co' },
    })
    expect(reset.statusCode).toBe(422)
    expect(reset.json().error.code).toBe('UNPROCESSABLE_MAIL_UNCONFIGURED')
  })
})

describe('portal session defenses and the account resources (S-24 E21, E22, R2, R10–R12)', () => {
  it('E21 refuses a cookie write from another origin, without one, and allows our own', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    const evil = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-out',
      headers: { cookie: `infinia_portal=${cookie}`, origin: 'https://evil.example' },
    })
    expect(evil.statusCode).toBe(403)
    expect(evil.json().error.code).toBe('FORBIDDEN_ORIGIN')
    const missing = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-out',
      headers: { cookie: `infinia_portal=${cookie}` },
    })
    expect(missing.statusCode).toBe(403)
    expect(missing.json().error.code).toBe('FORBIDDEN_ORIGIN')
    const own = await harness.app.inject({ method: 'POST', url: '/api/v1/auth/sign-out', headers: cookieHeader(cookie) })
    expect(own.statusCode).toBe(204)
  })

  it('E22 refuses a portal session the clock outlived', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    harness.clock.advance(15 * 24 * 60 * 60 * 1000)
    const response = await harness.app.inject({
      url: '/api/v1/account/devices',
      headers: { cookie: `infinia_portal=${cookie}` },
    })
    expect(response.statusCode).toBe(401)
    expect(response.json().error.code).toBe('UNAUTHORIZED')
  })

  it('updates the profile fields and stores an empty avatar as null', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    const renamed = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/account',
      headers: cookieHeader(cookie),
      payload: { displayName: 'Renamed', avatarUrl: 'https://cdn.example/me.png' },
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json()).toMatchObject({ displayName: 'Renamed', avatarUrl: 'https://cdn.example/me.png' })
    const cleared = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/account',
      headers: cookieHeader(cookie),
      payload: { avatarUrl: '' },
    })
    expect(cleared.json().avatarUrl).toBeNull()
  })

  it('changes the password and keeps the calling session', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    const changed = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/password',
      headers: cookieHeader(cookie),
      payload: { currentPassword: 'correct horse', newPassword: 'a better pass' },
    })
    expect(changed.statusCode).toBe(204)
    const session = await harness.app.inject({ url: '/api/v1/auth/session', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(session.json().account).not.toBeNull()
    const oldRejected = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'me@example.com', password: 'correct horse' },
    })
    expect(oldRejected.statusCode).toBe(400)
    const newAccepted = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'me@example.com', password: 'a better pass' },
    })
    expect(newAccepted.statusCode).toBe(200)
  })

  it('enrols a verified account as publisher, idempotently', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    for (let call = 0; call < 2; call += 1) {
      const enrolled = await harness.app.inject({ method: 'POST', url: '/api/v1/account/publisher', headers: cookieHeader(cookie) })
      expect(enrolled.statusCode).toBe(200)
      expect(enrolled.json().isPublisher).toBe(true)
    }
  })

  it('lists devices after an app authorization and revokes one', async () => {
    const cookie = await signUp(harness, { email: 'me@example.com', password: 'correct horse' })
    await exchangeAuthorization(harness, cookie, 'Infinia · Linux')
    const listed = await harness.app.inject({ url: '/api/v1/account/devices', headers: { cookie: `infinia_portal=${cookie}` } })
    const device = listed.json().items[0]
    expect(device).toMatchObject({ name: 'Infinia · Linux', current: false })
    const revoked = await harness.app.inject({
      method: 'DELETE',
      url: `/api/v1/account/devices/${device.id}`,
      headers: cookieHeader(cookie),
    })
    expect(revoked.statusCode).toBe(204)
    const again = await harness.app.inject({
      method: 'DELETE',
      url: `/api/v1/account/devices/${device.id}`,
      headers: cookieHeader(cookie),
    })
    expect(again.statusCode).toBe(204)
    const after = await harness.app.inject({ url: '/api/v1/account/devices', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(after.json()).toEqual({ items: [], nextCursor: null })
  })
})

describe('site config and publish refusal (S-24 R12, specs/website R25)', () => {
  it('answers the site config the host was composed with', async () => {
    const response = await harness.app.inject('/api/v1/site/config')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ name: 'Infinia', origin: CLOUD_PUBLIC_URL, mailConfigured: false })
  })

  it('refuses the publisher enrolment while the email is unverified', async () => {
    harness = cloudHarness({ mailConfigured: true })
    const cookie = await signUp(harness, { email: 'a@b.co', password: 'correct horse' })
    const refused = await harness.app.inject({ method: 'POST', url: '/api/v1/account/publisher', headers: cookieHeader(cookie) })
    expect(refused.statusCode).toBe(422)
    expect(refused.json().error.code).toBe('UNPROCESSABLE_EMAIL_UNVERIFIED')
  })
})

describe('pre-auth body cap (specs/account R4 补 〔2026-12-29 补 · 安全审查〕)', () => {
  /** One MiB of JSON that is also schema-invalid (`email` is a number). */
  function oversizeInvalidPayload(): Record<string, unknown> {
    return { email: 1, password: 'x'.repeat(1024 * 1024) }
  }

  it('a 1 MiB sign-in body answers 413 PAYLOAD_TOO_LARGE, not a parse', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: oversizeInvalidPayload(),
    })
    expect(response.statusCode).toBe(413)
    expect(response.json()).toEqual({ error: { code: 'PAYLOAD_TOO_LARGE', message: expect.any(String) } })
  })

  it('the other anonymous auth routes carry the same 64 KiB cap', async () => {
    for (const url of ['/api/v1/auth/sign-up', '/api/v1/auth/reset/request', '/api/v1/auth/reset/confirm', '/api/v1/oauth/token']) {
      const response = await harness.app.inject({ method: 'POST', url, payload: oversizeInvalidPayload() })
      expect(response.statusCode, url).toBe(413)
      expect(response.json().error.code, url).toBe('PAYLOAD_TOO_LARGE')
    }
  })

  it('bodies within the cap still reach the schema and answer INVALID_BODY', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'not-an-email', password: 'correct horse' },
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('INVALID_BODY')
  })
})
