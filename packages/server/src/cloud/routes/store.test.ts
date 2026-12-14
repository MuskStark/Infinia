import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CLOUD_PUBLIC_URL,
  cloudHarness,
  type CloudHarness,
  exchangeAuthorization,
  packageBytes,
  portalCookieOf,
  seedPublishedPackage,
  sha256HexOf,
} from './helpers.js'

/**
 * The public store routes over HTTP (card R10.16; specs/store E17, E19 and
 * the R16 catalog contract): the signed envelope with its ETag / 304, the
 * website's plain list, the counted download with its integrity headers.
 */

const DOC_TOOLS = { id: 'app.infinia.doc-tools', version: '1.2.0', servers: 2, skills: 1 }

let harness: CloudHarness
beforeEach(() => {
  // Mail off: sign-up then auto-verifies, which the publisher enrolment needs.
  harness = cloudHarness({ mailConfigured: false })
})
afterEach(() => harness.close())

async function catalog(headers: Record<string, string> = {}): Promise<{
  status: number
  body: string
  headers: Record<string, unknown>
  json: () => { payload: string; signature: { algorithm: string; keyId: string; value: string } }
}> {
  const response = await harness.app.inject({ url: '/api/v1/store/catalog', headers })
  return {
    status: response.statusCode,
    body: response.body,
    headers: response.headers as Record<string, unknown>,
    json: () => response.json(),
  }
}

async function ownerCookie(): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/auth/sign-in',
    payload: { email: 'dev@example.com', password: 'correct horse' },
  })
  expect(response.statusCode).toBe(200)
  return portalCookieOf(response)
}

describe('download, counting and yank (S-12 E17, R18)', () => {
  it('E17 serves the bytes with the integrity headers, counts, and yank hides the version', async () => {
    const { bytes } = await seedPublishedPackage(harness, DOC_TOOLS)
    const before = await catalog()
    const beforeBody = JSON.parse(before.json().payload) as { seq: number; packages: Array<{ downloads: number }> }
    expect(before.status).toBe(200)
    expect(beforeBody.packages[0]?.downloads).toBe(0)

    for (const expectedDownloads of [1, 2]) {
      const download = await harness.app.inject(
        `/api/v1/store/packages/${DOC_TOOLS.id}/versions/${DOC_TOOLS.version}/download`,
      )
      expect(download.statusCode).toBe(200)
      expect(download.headers['content-type']).toBe('application/octet-stream')
      expect(download.headers['content-length']).toBe(String(bytes.byteLength))
      expect(download.headers['content-disposition']).toBe(
        `attachment; filename="${DOC_TOOLS.id}-${DOC_TOOLS.version}.ipk"`,
      )
      expect(download.headers['x-infinia-package-sha256']).toBe(sha256HexOf(bytes))
      expect(download.rawPayload.equals(Buffer.from(bytes))).toBe(true)
      const after = await catalog()
      const afterBody = JSON.parse(after.json().payload) as { seq: number; packages: Array<{ downloads: number }> }
      expect(afterBody.packages[0]?.downloads).toBe(expectedDownloads)
      expect(afterBody.seq).toBe(beforeBody.seq + expectedDownloads)
    }

    const cookie = await ownerCookie()
    const yanked = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions/${DOC_TOOLS.version}/yank`,
      headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
    })
    expect(yanked.statusCode).toBe(200)
    const gone = await harness.app.inject(`/api/v1/store/packages/${DOC_TOOLS.id}/versions/${DOC_TOOLS.version}/download`)
    expect(gone.statusCode).toBe(404)
    expect(gone.json().error.code).toBe('VERSION_NOT_FOUND')
    const emptied = await catalog()
    expect((JSON.parse(emptied.json().payload) as { packages: unknown[] }).packages).toEqual([])
    const restored = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions/${DOC_TOOLS.version}/unyank`,
      headers: { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL },
    })
    expect(restored.statusCode).toBe(200)
    const back = await catalog()
    expect((JSON.parse(back.json().payload) as { packages: unknown[] }).packages).toHaveLength(1)
  })
})

describe('signed catalog and conditional requests (S-12 R16, R24)', () => {
  it('issues the signed envelope with a quoted ETag and no-cache on 200', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const first = await catalog()
    expect(first.status).toBe(200)
    expect(first.headers['cache-control']).toBe('no-cache')
    expect(String(first.headers.etag)).toMatch(/^"[0-9a-f]{64}"$/)
    const body = first.json()
    expect(body.signature).toMatchObject({ algorithm: 'Ed25519', keyId: 'k_00000001', value: expect.any(String) })
    expect(body.payload).toContain('app.infinia.doc-tools')
    const document = JSON.parse(body.payload) as { version: number; packages: unknown[] }
    expect(document.version).toBe(1)
    expect(document.packages).toHaveLength(1)
  })

  it('answers 304 for a matching If-None-Match — single, list or wildcard — and 200 for a stale one', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const initial = await catalog()
    const etag = String(initial.headers.etag)
    for (const header of [etag, '*', `"deadbeef", ${etag}`]) {
      const revalidated = await catalog({ 'if-none-match': header })
      expect(revalidated.status).toBe(304)
      expect(revalidated.headers.etag).toBe(etag)
      expect(revalidated.body).toBe('')
    }
    const fresh = await catalog({ 'if-none-match': '"stale"' })
    expect(fresh.status).toBe(200)
    expect(fresh.headers['cache-control']).toBe('no-cache')
  })
})

describe('the website catalog page (S-12 E19, R25)', () => {
  it('E19 lists plain entries, filters by query and category, and refuses an off-enum one', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const draft = await harness.accounts.signUp({
      body: { email: 'pdf@example.com', password: 'correct horse' },
      ip: '203.0.113.7',
    })
    await harness.accounts.enrolPublisher(draft.portalToken)
    await harness.publishing.createPackage({
      accountId: draft.account.id,
      body: { id: 'app.infinia.pdf', name: 'PDF', summary: 'Pdf tools.', description: '# PDF', category: 'data' },
    })

    const all = await harness.app.inject('/api/v1/store/packages')
    expect(all.statusCode).toBe(200)
    expect(all.json()).toEqual({ items: [expect.objectContaining({ id: DOC_TOOLS.id })], nextCursor: null })
    expect(all.body).not.toContain('signature')
    expect(all.body).not.toContain('"payload"')

    const queried = await harness.app.inject('/api/v1/store/packages?query=doc')
    expect(queried.json().items).toHaveLength(1)
    const byCategory = await harness.app.inject('/api/v1/store/packages?category=data')
    expect(byCategory.json()).toEqual({ items: [], nextCursor: null })
    const mismatched = await harness.app.inject('/api/v1/store/packages?query=pdf')
    expect(mismatched.json().items).toEqual([])
    const refused = await harness.app.inject('/api/v1/store/packages?category=nope')
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'category' } })
    const oversized = await harness.app.inject(`/api/v1/store/packages?query=${'x'.repeat(201)}`)
    expect(oversized.statusCode).toBe(400)
    expect(oversized.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'query' } })
  })
})

describe('paid download and entitlements (R27 〔2026-12-13 补 · 付费预留〕)', () => {
  const PAID = { id: 'app.infinia.paid', version: '2.0.0', servers: 1, skills: 0 }
  const FREE = { id: 'app.infinia.free', version: '1.0.0', servers: 0, skills: 1 }
  const ACCESS = { mode: 'paid' as const, price: { currency: 'USD', amount: 900 } }

  /** Publishes one free and one paid package for the same owner. */
  async function paidShelf(): Promise<string> {
    const session = await harness.accounts.signUp({ body: { email: 'dev@example.com', password: 'correct horse' }, ip: '203.0.113.7' })
    await harness.accounts.enrolPublisher(session.portalToken)
    for (const [plan, access] of [
      [FREE, undefined],
      [PAID, ACCESS],
    ] as const) {
      harness.inspector.enqueue(access === undefined ? { ...plan } : { ...plan, access })
      await harness.publishing.createPackage({
        accountId: session.account.id,
        body: { id: plan.id, name: plan.id, summary: 'Docs.', description: '# Docs', category: 'other' },
      })
      await harness.publishing.uploadVersion({ accountId: session.account.id, packageId: plan.id, bytes: packageBytes(plan.id.length), changelog: null })
      await harness.publishing.publish(session.account.id, plan.id)
    }
    return portalCookieOf(await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-in',
      payload: { email: 'dev@example.com', password: 'correct horse' },
    }))
  }

  it('free downloads stay anonymous; paid downloads need the account entitlement, granted over the admin service', async () => {
    await paidShelf()

    // The free version answers anonymously, exactly as before.
    const free = await harness.app.inject(`/api/v1/store/packages/${FREE.id}/versions/${FREE.version}/download`)
    expect(free.statusCode).toBe(200)

    // The paid version refuses anonymously, with the new distinct code.
    const anonymous = await harness.app.inject(`/api/v1/store/packages/${PAID.id}/versions/${PAID.version}/download`)
    expect(anonymous.statusCode).toBe(403)
    expect(anonymous.json().error.code).toBe('FORBIDDEN_ENTITLEMENT_REQUIRED')

    // The account read route starts empty; a service-level grant then lets
    // the same account's cookie through (the admin CLI writes via the same
    // service, specs/cli R14).
    const cookie = await ownerCookie()
    const before = await harness.app.inject({ url: '/api/v1/account/entitlements', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(before.statusCode).toBe(200)
    expect(before.json()).toEqual({ items: [], nextCursor: null })

    const account = await harness.accounts.requireSession(cookie)
    await harness.entitlements.adminGrant({ email: account.account.email, packageId: PAID.id, untilMs: null })
    const after = await harness.app.inject({ url: '/api/v1/account/entitlements', headers: { cookie: `infinia_portal=${cookie}` } })
    expect(after.json()).toEqual({ items: [{ packageId: PAID.id, expiresAt: null, source: 'grant' }], nextCursor: null })

    const entitled = await harness.app.inject({
      url: `/api/v1/store/packages/${PAID.id}/versions/${PAID.version}/download`,
      headers: { cookie: `infinia_portal=${cookie}` },
    })
    expect(entitled.statusCode).toBe(200)

    await harness.entitlements.adminRevoke({ email: account.account.email, packageId: PAID.id })
    const revoked = await harness.app.inject({
      url: `/api/v1/store/packages/${PAID.id}/versions/${PAID.version}/download`,
      headers: { cookie: `infinia_portal=${cookie}` },
    })
    expect(revoked.statusCode).toBe(403)
    expect(revoked.json().error.code).toBe('FORBIDDEN_ENTITLEMENT_REQUIRED')
  })

  it('a bearer device token also authenticates a paid download, and a bad one still fails', async () => {
    await paidShelf()
    const cookie = await ownerCookie()
    const tokens = await exchangeAuthorization(harness, cookie)
    const account = await harness.accounts.requireSession(cookie)
    await harness.entitlements.adminGrant({ email: account.account.email, packageId: PAID.id, untilMs: null })

    const withToken = await harness.app.inject({
      url: `/api/v1/store/packages/${PAID.id}/versions/${PAID.version}/download`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    })
    expect(withToken.statusCode).toBe(200)
    const bad = await harness.app.inject({
      url: `/api/v1/store/packages/${PAID.id}/versions/${PAID.version}/download`,
      headers: { authorization: `Bearer at_not_a_token` },
    })
    expect(bad.statusCode).toBe(401)
  })

  it('R26 the catalog entry carries the paid access; the free entry carries none', async () => {
    await paidShelf()
    const list = await harness.app.inject('/api/v1/store/packages')
    const entries = list.json().items as Array<{ id: string; access?: unknown }>
    expect(entries.find((entry) => entry.id === PAID.id)?.access).toEqual(ACCESS)
    expect('access' in (entries.find((entry) => entry.id === FREE.id) ?? {})).toBe(false)
  })
})

describe('one entry and the 404s (S-12 R25, R18)', () => {
  it('serves one plain entry; drafts, unknown ids and unknown versions read as not found', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const entry = await harness.app.inject(`/api/v1/store/packages/${DOC_TOOLS.id}`)
    expect(entry.statusCode).toBe(200)
    expect(entry.json()).toMatchObject({ id: DOC_TOOLS.id, 'latest': { version: DOC_TOOLS.version } })
    const unknown = await harness.app.inject('/api/v1/store/packages/app.infinia.nope')
    expect(unknown.statusCode).toBe(404)
    expect(unknown.json().error.code).toBe('PACKAGE_NOT_FOUND')
    const unknownVersion = await harness.app.inject(
      `/api/v1/store/packages/${DOC_TOOLS.id}/versions/9.9.9/download`,
    )
    expect(unknownVersion.statusCode).toBe(404)
    expect(unknownVersion.json().error.code).toBe('VERSION_NOT_FOUND')
    const draft = await harness.accounts.signUp({
      body: { email: 'pdf@example.com', password: 'correct horse' },
      ip: '203.0.113.7',
    })
    await harness.accounts.enrolPublisher(draft.portalToken)
    await harness.publishing.createPackage({
      accountId: draft.account.id,
      body: { id: 'app.infinia.pdf', name: 'PDF', summary: 'Pdf tools.', description: '# PDF', category: 'data' },
    })
    harness.inspector.enqueue({ id: 'app.infinia.pdf', version: '1.0.0' })
    await harness.publishing.uploadVersion({
      accountId: draft.account.id,
      packageId: 'app.infinia.pdf',
      bytes: packageBytes(3),
      changelog: null,
    })
    const unpublished = await harness.app.inject('/api/v1/store/packages/app.infinia.pdf/versions/1.0.0/download')
    expect(unpublished.statusCode).toBe(404)
    expect(unpublished.json().error.code).toBe('PACKAGE_NOT_FOUND')
  })
})
