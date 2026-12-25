import { TokenSetSchema } from '@infinia/v2-protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  CLOUD_PUBLIC_URL,
  CLOUD_REQUEST_IP,
  cloudHarness,
  exchangeAuthorization,
  type CloudHarness,
  packageBytes,
  portalCookieOf,
  seedPublishedPackage,
  sha256HexOf,
} from './helpers.js'

/**
 * The publisher routes over HTTP (card R10.16; specs/store E14–E16, E18,
 * R19–R22): package creation, version uploads with the changelog parameter,
 * the shelf changes, the R19 guards, the 20 MiB cap and the media type.
 */

const DOC_TOOLS = { id: 'app.infinia.doc-tools', version: '1.2.0', servers: 2, skills: 1 }

let harness: CloudHarness
beforeEach(() => {
  // Mail off: sign-up then auto-verifies, which the publisher enrolment needs.
  harness = cloudHarness({ mailConfigured: false })
})
afterEach(() => harness.close())

/** Signs a portal cookie in over HTTP for an account `seedPublishedPackage` created. */
async function ownerCookie(email = 'dev@example.com'): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/auth/sign-in',
    payload: { email, password: 'correct horse' },
  })
  expect(response.statusCode).toBe(200)
  return portalCookieOf(response)
}

function ownHeaders(cookie: string): Record<string, string> {
  return { cookie: `infinia_portal=${cookie}`, origin: CLOUD_PUBLIC_URL }
}

async function createPackage(cookie: string, body: Record<string, unknown>): Promise<number> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/v1/store/publisher/packages',
    headers: ownHeaders(cookie),
    payload: body,
  })
  return response.statusCode
}

async function upload(cookie: string, packageId: string, bytes: Uint8Array, changelog?: string): Promise<number> {
  const query = changelog === undefined ? '' : `?changelog=${encodeURIComponent(changelog)}`
  const response = await harness.app.inject({
    method: 'POST',
    url: `/api/v1/store/publisher/packages/${packageId}/versions${query}`,
    headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
    payload: Buffer.from(bytes),
  })
  return response.statusCode
}

describe('the publish flow (S-12 E14, R20–R22)', () => {
  it('E14 creates a draft, uploads a version and puts it on the shelf — seq moves only on change', async () => {
    const signedUp = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/sign-up',
      payload: { email: 'dev@example.com', password: 'correct horse', displayName: 'Dev' },
    })
    const cookie = portalCookieOf(signedUp)
    const enrolled = await harness.app.inject({ method: 'POST', url: '/api/v1/account/publisher', headers: ownHeaders(cookie) })
    expect(enrolled.json().isPublisher).toBe(true)

    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages',
      headers: ownHeaders(cookie),
      payload: {
        id: DOC_TOOLS.id,
        name: 'Doc Tools',
        summary: 'Docs.',
        description: '# Doc Tools',
        category: 'productivity',
      },
    })
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({
      id: DOC_TOOLS.id,
      status: 'draft',
      versions: [],
      tags: [],
      iconEmoji: null,
      homepage: null,
      repository: null,
    })

    const bytes = packageBytes(7)
    harness.inspector.enqueue(DOC_TOOLS)
    const uploaded = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions?changelog=First`,
      headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
      payload: Buffer.from(bytes),
    })
    expect(uploaded.statusCode).toBe(201)
    expect(uploaded.json()).toMatchObject({
      version: DOC_TOOLS.version,
      changelog: 'First',
      sha256: sha256HexOf(bytes),
      size: bytes.byteLength,
      permissions: ['exec', 'network'],
      yanked: false,
    })
    expect(harness.blobs.keys()).toEqual([`${DOC_TOOLS.id}/${DOC_TOOLS.version}.ipk`])

    const before = await harness.app.inject('/api/v1/store/catalog')
    expect((JSON.parse(before.json().payload) as { packages: unknown[]; seq: number })).toMatchObject({ packages: [], seq: 1 })
    const published = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/publish`,
      headers: ownHeaders(cookie),
    })
    expect(published.statusCode).toBe(200)
    expect(published.json().status).toBe('published')
    const after = await harness.app.inject('/api/v1/store/catalog')
    const document = JSON.parse(after.json().payload) as {
      seq: number
      packages: Array<{ id: string; downloads: number; publisher: { name: string; verified: boolean }; latest: { version: string } }>
    }
    expect(document.seq).toBe(2)
    expect(document.packages).toEqual([
      expect.objectContaining({
        id: DOC_TOOLS.id,
        downloads: 0,
        publisher: { name: 'Dev', verified: false },
        latest: expect.objectContaining({ version: DOC_TOOLS.version }),
      }),
    ])
  })

  it('defaults the changelog to null when the query parameter is absent', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    harness.inspector.enqueue({ id: DOC_TOOLS.id, version: '1.3.0' })
    const status = await upload(cookie, DOC_TOOLS.id, packageBytes(9))
    expect(status).toBe(201)
    const listed = await harness.app.inject({ url: '/api/v1/store/publisher/packages', headers: ownHeaders(cookie) })
    const versions = listed.json().items[0].versions
    expect(versions[1]).toMatchObject({ version: '1.3.0', changelog: null })
  })

  it('refuses a changelog past the 4000-character field limit and keeps the package readable', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions?changelog=${'x'.repeat(4001)}`,
      headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
      payload: Buffer.from(packageBytes(9)),
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error).toMatchObject({ code: 'INVALID_QUERY', details: { path: 'changelog' } })
    const entry = await harness.app.inject({ url: `/api/v1/store/packages/${DOC_TOOLS.id}` })
    expect(entry.statusCode).toBe(200)
    expect(entry.json().versions).toHaveLength(1)
  })

  it('updates the own package fields', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    const renamed = await harness.app.inject({
      method: 'PATCH',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}`,
      headers: ownHeaders(cookie),
      payload: { name: 'Renamed Tools' },
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json()).toMatchObject({ id: DOC_TOOLS.id, name: 'Renamed Tools' })
  })
})

describe('no cross-owner mutation over HTTP (〔2026-12-13 补 · 代码审查〕, specs/store R19)', () => {
  it('a second publisher is FORBIDDEN_NOT_OWNER on every mutating route of another’s package', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const other = await harness.accounts.signUp({
      body: { email: 'other@example.com', password: 'correct horse' },
      ip: '203.0.113.8',
    })
    await harness.accounts.enrolPublisher(other.portalToken)
    const cookie = portalCookieOf(
      await harness.app.inject({
        method: 'POST',
        url: '/api/v1/auth/sign-in',
        payload: { email: 'other@example.com', password: 'correct horse' },
      }),
    )
    const headers = ownHeaders(cookie)
    const attempts: Array<{ method: string; url: string; payload?: unknown }> = [
      { method: 'PATCH', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools', payload: { name: 'Hijacked' } },
      { method: 'POST', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/publish' },
      { method: 'POST', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/unpublish' },
      { method: 'POST', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/versions', payload: Buffer.from(packageBytes(11)) },
      { method: 'POST', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/versions/1.2.0/yank' },
      { method: 'POST', url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/versions/1.2.0/unyank' },
    ]
    for (const attempt of attempts) {
      const response = await harness.app.inject({
        method: attempt.method,
        url: attempt.url,
        headers:
          attempt.method === 'POST' && attempt.url.includes('/versions')
            ? { ...headers, 'content-type': 'application/octet-stream' }
            : headers,
        ...(attempt.payload === undefined ? {} : { payload: attempt.payload as Buffer | Record<string, unknown> }),
      })
      expect(response.statusCode, `${attempt.method} ${attempt.url}`).toBe(403)
      expect(response.json().error.code, `${attempt.method} ${attempt.url}`).toBe('FORBIDDEN_NOT_OWNER')
    }
  })

  it('no publisher route trusts an account id from the body — ownership comes from the session', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const outsider = await harness.accounts.signUp({
      body: { email: 'plain@example.com', password: 'correct horse' },
      ip: '203.0.113.9',
    })
    await harness.accounts.enrolPublisher(outsider.portalToken)
    const headers = ownHeaders(await ownerCookie('plain@example.com'))
    // Claiming to act for the owner in the body changes nothing: the caller
    // is still the session's account, and the package is not theirs.
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/publish',
      headers,
      payload: { accountId: 'acc_000000000000' },
    })
    expect(response.statusCode).toBe(403)
    expect(response.json().error.code).toBe('FORBIDDEN_NOT_OWNER')
  })
})

describe('the admin role on HTTP routes (〔2026-12-13 补 · 代码审查〕, specs/store R15/R19/R23)', () => {
  it('grant-admin flips the catalog verified badge — the role DOES work online', async () => {
    await seedPublishedPackage(harness, { ...DOC_TOOLS, name: 'Doc Tools' }, 'staff@example.com')
    const before = await harness.app.inject({ method: 'GET', url: '/api/v1/store/packages/app.infinia.doc-tools' })
    expect(before.json().publisher).toEqual({ name: 'staff', verified: false })
    // The exact call `infinia cloud admin grant-admin` makes (direct store).
    await harness.accounts.setAdmin('staff@example.com', true)
    const after = await harness.app.inject({ method: 'GET', url: '/api/v1/store/packages/app.infinia.doc-tools' })
    expect(after.json().publisher).toEqual({ name: 'staff', verified: true })
  })

  it('an admin without publisher rights is still FORBIDDEN_PUBLISHER_REQUIRED (R19)', async () => {
    await harness.accounts.signUp({ body: { email: 'boss@example.com', password: 'correct horse' }, ip: CLOUD_REQUEST_IP })
    await harness.accounts.setAdmin('boss@example.com', true)
    const cookie = await ownerCookie('boss@example.com')
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages',
      headers: ownHeaders(cookie),
      payload: { id: 'app.infinia.admin-tool', name: 'Admin Tool', summary: 'Nope.', description: '# No', category: 'productivity' },
    })
    expect(created.statusCode).toBe(403)
    expect(created.json().error.code).toBe('FORBIDDEN_PUBLISHER_REQUIRED')
  })

  it('an admin who is not the owner cannot shelve someone else’s package (R19)', async () => {
    await seedPublishedPackage(harness, { ...DOC_TOOLS, name: 'Doc Tools' }, 'dev@example.com')
    await harness.accounts.signUp({ body: { email: 'boss@example.com', password: 'correct horse' }, ip: CLOUD_REQUEST_IP })
    await harness.accounts.setAdmin('boss@example.com', true)
    const cookie = await ownerCookie('boss@example.com')
    const unshelved = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages/app.infinia.doc-tools/unpublish',
      headers: ownHeaders(cookie),
    })
    expect(unshelved.statusCode).toBe(403)
    // A non-publisher is refused one step earlier; the ownership check comes
    // after enrolment — either code pins R19's "admin is not the owner".
    expect(['FORBIDDEN_PUBLISHER_REQUIRED', 'FORBIDDEN_NOT_OWNER']).toContain(unshelved.json().error.code)
  })
})

describe('the R19 guards (S-12 E15)', () => {
  it('E15 refuses duplicates, non-publishers, non-owners and a repeated version', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const other = await harness.accounts.signUp({
      body: { email: 'other@example.com', password: 'correct horse' },
      ip: '203.0.113.8',
    })
    await harness.accounts.enrolPublisher(other.portalToken)
    const outsider = await harness.accounts.signUp({
      body: { email: 'plain@example.com', password: 'correct horse' },
      ip: '203.0.113.9',
    })
    const otherCookie = await ownerCookie('other@example.com')
    const outsiderCookie = await ownerCookie('plain@example.com')

    const duplicate = await createPackage(otherCookie, {
      id: DOC_TOOLS.id,
      name: 'Doc Tools',
      summary: 'Docs.',
      description: '# Doc Tools',
      category: 'productivity',
    })
    expect(duplicate).toBe(409)
    const nonPublisher = await createPackage(outsiderCookie, {
      id: 'app.infinia.plain',
      name: 'Plain',
      summary: 'Plain.',
      description: '# Plain',
      category: 'other',
    })
    expect(nonPublisher).toBe(403)
    const notOwner = await upload(otherCookie, DOC_TOOLS.id, packageBytes(11))
    expect(notOwner).toBe(403)
    const ownerCookieValue = await ownerCookie()
    // The same package bytes again: inspection passes, the version clash is what refuses.
    harness.inspector.enqueue(DOC_TOOLS)
    const repeated = await upload(ownerCookieValue, DOC_TOOLS.id, packageBytes(12), 'Again')
    expect(repeated).toBe(409)
  })

  it('answers 401 without a session or a token and 403 for a non-publisher listing', async () => {
    const anonymous = await harness.app.inject('/api/v1/store/publisher/packages')
    expect(anonymous.statusCode).toBe(401)
    expect(anonymous.json().error.code).toBe('UNAUTHORIZED')
    const outsider = await harness.accounts.signUp({
      body: { email: 'plain@example.com', password: 'correct horse' },
      ip: '203.0.113.9',
    })
    const refused = await harness.app.inject({
      url: '/api/v1/store/publisher/packages',
      headers: { cookie: `infinia_portal=${outsider.portalToken}` },
    })
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error.code).toBe('FORBIDDEN_PUBLISHER_REQUIRED')
  })

  it('accepts a bearer access token on the portal-or-token routes', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    const set = TokenSetSchema.parse(await exchangeAuthorization(harness, cookie))
    const listed = await harness.app.inject({
      url: '/api/v1/store/publisher/packages',
      headers: { authorization: `Bearer ${set.accessToken}` },
    })
    expect(listed.statusCode).toBe(200)
    expect(listed.json()).toEqual({ items: [expect.objectContaining({ id: DOC_TOOLS.id })], nextCursor: null })
  })
})

describe('upload refusals (S-12 E16, R21)', () => {
  it('E16 refuses bytes that are not a package, a foreign manifest id, and an empty publish', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()

    harness.inspector.enqueueInvalid('ARCHIVE')
    const archive = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions`,
      headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
      payload: Buffer.from(packageBytes(21)),
    })
    expect(archive.statusCode).toBe(422)
    expect(archive.json().error).toMatchObject({ code: 'UNPROCESSABLE_PACKAGE_INVALID', details: { reason: 'ARCHIVE' } })

    harness.inspector.enqueue({ id: 'app.infinia.other', version: '1.2.0' })
    const foreign = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions`,
      headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
      payload: Buffer.from(packageBytes(22)),
    })
    expect(foreign.statusCode).toBe(422)
    expect(foreign.json().error).toMatchObject({ code: 'UNPROCESSABLE_PACKAGE_INVALID', details: { reason: 'MANIFEST' } })

    const emptyCreated = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages',
      headers: ownHeaders(cookie),
      payload: { id: 'app.infinia.empty', name: 'Empty', summary: 'Empty.', description: '# Empty', category: 'other' },
    })
    expect(emptyCreated.statusCode).toBe(201)
    const emptyPublish = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/store/publisher/packages/app.infinia.empty/publish',
      headers: ownHeaders(cookie),
    })
    expect(emptyPublish.statusCode).toBe(422)
    expect(emptyPublish.json().error.code).toBe('UNPROCESSABLE_PACKAGE_EMPTY')
  })

  it('caps an upload at 20 MiB and refuses any other media type', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    const tooLarge = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions`,
      headers: { ...ownHeaders(cookie), 'content-type': 'application/octet-stream' },
      payload: Buffer.alloc(20 * 1024 * 1024 + 1, 1),
    })
    expect(tooLarge.statusCode).toBe(413)
    expect(tooLarge.json().error.code).toBe('PAYLOAD_TOO_LARGE')
    const wrongType = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/versions`,
      headers: { ...ownHeaders(cookie), 'content-type': 'text/plain' },
      payload: 'bytes',
    })
    expect(wrongType.statusCode).toBe(400)
    expect(wrongType.json().error.code).toBe('INVALID_BODY')
    expect(wrongType.json().error.message).toContain('application/octet-stream')
  })
})

describe('admin suspension (S-12 E18, R23)', () => {
  it('E18 hides a suspended package and blocks publish and upload until reinstated', async () => {
    await seedPublishedPackage(harness, DOC_TOOLS)
    const cookie = await ownerCookie()
    // E18's `infinia cloud admin suspend` step: the cloud has no admin HTTP
    // route on purpose (specs/store R23), so the test drives the service.
    await harness.publishing.adminSuspend(DOC_TOOLS.id)
    const suspended = await harness.app.inject('/api/v1/store/catalog')
    expect((JSON.parse(suspended.json().payload) as { packages: unknown[] }).packages).toEqual([])
    const publish = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/publish`,
      headers: ownHeaders(cookie),
    })
    expect(publish.statusCode).toBe(409)
    expect(publish.json().error.code).toBe('PACKAGE_SUSPENDED')
    harness.inspector.enqueue({ id: DOC_TOOLS.id, version: '1.3.0' })
    const uploadStatus = await upload(cookie, DOC_TOOLS.id, packageBytes(31))
    expect(uploadStatus).toBe(409)
    await harness.publishing.adminReinstate(DOC_TOOLS.id)
    const reinstated = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/store/publisher/packages/${DOC_TOOLS.id}/publish`,
      headers: ownHeaders(cookie),
    })
    expect(reinstated.statusCode).toBe(200)
    expect(reinstated.json().status).toBe('published')
  })
})
