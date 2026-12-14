import { FakeClock, JsonValueSchema, type EntitlementList } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { CloudError } from './errors.js'
import { createMutex } from './mutex.js'
import {
  ACCOUNTS,
  type AccountRow,
  ENTITLEMENTS,
  EntitlementRowSchema,
  entitlementKey,
  PACKAGES,
  PackageRowSchema,
  readRow,
} from './rows.js'
import { FakeCloudStore } from './testing.js'
import { EntitlementService } from './entitlements.js'

const NOW = 1_700_000_000_000
const ISO_NOW = new Date(NOW).toISOString()
const DEV = 'acc_000000000001'
const EMAIL = 'dev@example.com'
const DOC_TOOLS = 'app.infinia.doc-tools'
const ISO_LATER = '2027-01-01T00:00:00.000Z'

/**
 * specs/store R27 (〔2026-12-13 补 · 付费预留〕): the entitlement table, its
 * admin grant / revoke and the download guard — keyed `<account>@<package>`,
 * `source:'grant'` while purchases do not exist, expiry read against the
 * clock, revocation idempotent, and unknown emails / packages refused.
 */

function seedAccount(store: FakeCloudStore, id: string, email: string): void {
  const row: AccountRow = {
    id,
    email,
    passwordHash: 'scrypt$1$salt$hash',
    displayName: 'Dev',
    avatarUrl: null,
    emailVerified: true,
    isAdmin: false,
    isPublisher: true,
    createdAt: ISO_NOW,
  }
  store.seed(ACCOUNTS, email, JsonValueSchema.parse(row), id)
}

function seedPackage(store: FakeCloudStore, id: string, ownerId: string): void {
  const row = PackageRowSchema.parse({
    id,
    name: 'Doc Tools',
    summary: 'Docs.',
    description: '# Docs',
    category: 'other',
    iconEmoji: null,
    tags: [],
    homepage: null,
    repository: null,
    status: 'published',
    downloads: 0,
    versions: [],
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ownerAccountId: ownerId,
    versionDownloads: {},
  })
  store.seed(PACKAGES, id, JsonValueSchema.parse(row), ownerId)
}

function service(store: FakeCloudStore, clock = new FakeClock(NOW)): EntitlementService {
  return new EntitlementService({ store, clock, mutex: createMutex() })
}

describe('EntitlementService (R27)', () => {
  it('grant writes the keyed row with source grant, and grant is idempotent (re-points the expiry)', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, DEV, EMAIL)
    seedPackage(store, DOC_TOOLS, DEV)
    const grants = service(store)

    const row = await grants.adminGrant({ email: EMAIL, packageId: DOC_TOOLS, untilMs: null })
    expect(row).toMatchObject({ accountId: DEV, packageId: DOC_TOOLS, expiresAt: null, source: 'grant' })
    expect(await readRow(store, ENTITLEMENTS, entitlementKey(DEV, DOC_TOOLS), EntitlementRowSchema)).toEqual(row)

    const again = await grants.adminGrant({ email: EMAIL, packageId: DOC_TOOLS, untilMs: new Date(ISO_LATER).getTime() })
    expect(again.expiresAt).toBe(ISO_LATER)
    expect(again.createdAt).toBe(row.createdAt)
    expect((await grants.listForAccount(DEV)).items).toEqual([{ packageId: DOC_TOOLS, expiresAt: ISO_LATER, source: 'grant' }])
  })

  it('revoke deletes the row and is idempotent', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, DEV, EMAIL)
    seedPackage(store, DOC_TOOLS, DEV)
    const grants = service(store)
    await grants.adminGrant({ email: EMAIL, packageId: DOC_TOOLS, untilMs: null })
    await grants.adminRevoke({ email: EMAIL, packageId: DOC_TOOLS })
    await grants.adminRevoke({ email: EMAIL, packageId: DOC_TOOLS })
    expect(await grants.listForAccount(DEV)).toEqual({ items: [], nextCursor: null })
  })

  it('hasValid/validOf read expiry against the clock; listForAccount keeps expired rows visible', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, DEV, EMAIL)
    seedPackage(store, DOC_TOOLS, DEV)
    const grants = service(store)
    await grants.adminGrant({ email: EMAIL, packageId: DOC_TOOLS, untilMs: NOW + 1000 })
    expect(await grants.hasValid(DEV, DOC_TOOLS)).toBe(true)
    // The same grant read by a clock past its expiry is invalid, but still listed.
    const late = service(store, new FakeClock(NOW + 2000))
    expect(await late.hasValid(DEV, DOC_TOOLS)).toBe(false)
    expect((await late.listForAccount(DEV)).items).toHaveLength(1)
    // Another package: nothing to validate.
    expect(await grants.hasValid(DEV, 'app.infinia.other')).toBe(false)
  })

  it('refuses unknown emails and unknown package ids', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, DEV, EMAIL)
    seedPackage(store, DOC_TOOLS, DEV)
    const grants = service(store)
    await expect(grants.adminGrant({ email: 'nobody@example.com', packageId: DOC_TOOLS, untilMs: null })).rejects.toMatchObject({
      code: 'ACCOUNT_NOT_FOUND',
    })
    await expect(grants.adminGrant({ email: EMAIL, packageId: 'app.infinia.missing', untilMs: null })).rejects.toBeInstanceOf(CloudError)
    await expect(grants.adminGrant({ email: EMAIL, packageId: 'not-an-id', untilMs: null })).rejects.toBeTruthy()
  })
})
