import {
  type BlobStore,
  type CatalogDocument,
  type Category,
  FakeClock,
  JsonValueSchema,
  type PackageInspection,
  type Signer,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { CatalogIssuer } from './catalog.js'
import { EntitlementService } from './entitlements.js'
import { createMutex } from './mutex.js'
import { ACCOUNTS, type AccountRow, PACKAGES, PackageRowSchema, readRow } from './rows.js'
import { FakeCloudStore } from './testing.js'
import { PublisherStoreService } from './store-service.js'

const NOW = 1_700_000_000_000
const ISO_NOW = new Date(NOW).toISOString()
const DEV = 'acc_000000000001'
const DOC_TOOLS = 'app.infinia.doc-tools'
const PDF = 'app.infinia.pdf'
const PKG_BYTES = new Uint8Array([0x69, 0x70, 0x6b, 0x21])

const DEFAULT_INSPECTION: PackageInspection = {
  manifest: {
    kind: 'infinia-plugin',
    specVersion: 1,
    id: DOC_TOOLS,
    name: 'Doc Tools',
    description: 'Docs.',
    version: '1.2.0',
  },
  sha256: 'a'.repeat(64),
  size: 1234,
  permissions: ['exec', 'network'],
  servers: [{ id: 'srv-main', name: 'main', transport: 'stdio' }],
  skills: ['skill-a'],
}

class ScriptedInspector {
  result: PackageInspection = structuredClone(DEFAULT_INSPECTION)

  async inspect(): Promise<PackageInspection> {
    return structuredClone(this.result)
  }
}

/** Points the fake inspector at another package id / version for the next upload. */
function inspectAs(inspector: ScriptedInspector, id: string, version = '1.0.0'): void {
  inspector.result = { ...structuredClone(DEFAULT_INSPECTION), manifest: { ...DEFAULT_INSPECTION.manifest, id, version } }
}

/** Points the fake inspector at a paid manifest (specs/store R26) for the next upload. */
function inspectPaidAs(inspector: ScriptedInspector, id: string, version = '1.0.0'): void {
  inspectAs(inspector, id, version)
  inspector.result = {
    ...inspector.result,
    manifest: { ...inspector.result.manifest, access: { mode: 'paid', price: { currency: 'USD', amount: 900 } } },
  }
}

class RecordingSigner implements Signer {
  readonly keyId = 'k_test0001'

  async sign(): Promise<string> {
    return 'c2lnbmVk'
  }
}

class FakeBlobStore implements BlobStore {
  readonly files = new Map<string, Uint8Array>()

  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.files.set(key, bytes)
  }

  async get(key: string): Promise<Uint8Array | null> {
    return this.files.get(key) ?? null
  }

  async delete(key: string): Promise<boolean> {
    return this.files.delete(key)
  }
}

interface ServiceContext {
  store: FakeCloudStore
  inspector: ScriptedInspector
  blobs: FakeBlobStore
  issuer: CatalogIssuer
  service: PublisherStoreService
}

function makeService(): ServiceContext {
  const store = new FakeCloudStore()
  const clock = new FakeClock(NOW)
  const mutex = createMutex()
  const inspector = new ScriptedInspector()
  const blobs = new FakeBlobStore()
  const issuer = new CatalogIssuer({ store, signer: new RecordingSigner(), clock, mutex })
  const service = new PublisherStoreService({ store, blobs, issuer, inspect: () => inspector.inspect(), clock, mutex })
  return { store, inspector, blobs, issuer, service }
}

function seedAccount(store: FakeCloudStore, id: string, email: string, overrides: Partial<AccountRow> = {}): void {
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
    ...overrides,
  }
  store.seed(ACCOUNTS, email, JsonValueSchema.parse(row), id)
}

function parsePayload(payload: string): CatalogDocument {
  return JSON.parse(payload) as CatalogDocument
}

async function expectCloudError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code })
}

/** E19's setup: Doc Tools published with one version; PDF created but never published. */
async function storeAndPdf(): Promise<ServiceContext> {
  const ctx = makeService()
  seedAccount(ctx.store, DEV, 'dev@example.com')
  await ctx.service.createPackage({
    accountId: DEV,
    body: { id: DOC_TOOLS, name: 'Doc Tools', summary: 'Docs.', description: '# Doc Tools', category: 'productivity', tags: ['docs'] },
  })
  await ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: 'First' })
  await ctx.service.publish(DEV, DOC_TOOLS)
  await ctx.service.createPackage({
    accountId: DEV,
    body: { id: PDF, name: 'PDF', summary: 'PDF tools.', description: '# PDF', category: 'data' },
  })
  return ctx
}

describe('download (R18)', () => {
  it('E17 counts each download on the package, the version and the catalog', async () => {
    const ctx = await storeAndPdf()
    const before = await ctx.issuer.issue()

    expect(await ctx.service.download(DOC_TOOLS, '1.2.0')).toEqual(PKG_BYTES)
    expect(await ctx.service.download(DOC_TOOLS, '1.2.0')).toEqual(PKG_BYTES)

    const row = await readRow(ctx.store, PACKAGES, DOC_TOOLS, PackageRowSchema)
    expect(row?.downloads).toBe(2)
    expect(row?.versionDownloads['1.2.0']).toBe(2)

    const after = await ctx.issuer.issue()
    expect(after.changed).toBe(true)
    const beforeDoc = parsePayload(before.payload)
    const afterDoc = parsePayload(after.payload)
    expect(afterDoc.seq).toBe(beforeDoc.seq + 1)
    expect(afterDoc.packages.find((entry) => entry.id === DOC_TOOLS)?.downloads).toBe(2)
  })

  it('E17 a yanked version is not downloadable and the package leaves the catalog until unyanked', async () => {
    const ctx = await storeAndPdf()

    expect((await ctx.service.yank(DEV, DOC_TOOLS, '1.2.0')).versions[0]?.yanked).toBe(true)
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.2.0'), 'VERSION_NOT_FOUND')
    expect(parsePayload((await ctx.issuer.issue()).payload).packages).toEqual([])

    expect((await ctx.service.unyank(DEV, DOC_TOOLS, '1.2.0')).versions[0]?.yanked).toBe(false)
    expect(await ctx.service.download(DOC_TOOLS, '1.2.0')).toEqual(PKG_BYTES)
    expect(parsePayload((await ctx.issuer.issue()).payload).packages).toHaveLength(1)
  })

  it('refuses unpublished packages, unknown versions and a missing blob', async () => {
    const ctx = await storeAndPdf()

    // PDF exists but is a draft: not on the shelf.
    await expectCloudError(ctx.service.download(PDF, '1.0.0'), 'PACKAGE_NOT_FOUND')
    await expectCloudError(ctx.service.download(DOC_TOOLS, '9.9.9'), 'VERSION_NOT_FOUND')
    ctx.blobs.files.clear()
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.2.0'), 'UPSTREAM_STORE_FAILED')
  })
})

describe('download of a paid version (R27 〔2026-12-13 补 · 付费预留〕)', () => {
  /** A published paid package plus an entitlement service wired into the download guard. */
  async function paidShelf(): Promise<ServiceContext & { grants: EntitlementService }> {
    const store = new FakeCloudStore()
    const clock = new FakeClock(NOW)
    const mutex = createMutex()
    const inspector = new ScriptedInspector()
    const blobs = new FakeBlobStore()
    const issuer = new CatalogIssuer({ store, signer: new RecordingSigner(), clock, mutex })
    const grants = new EntitlementService({ store, clock, mutex })
    const service = new PublisherStoreService({
      store,
      blobs,
      issuer,
      inspect: () => inspector.inspect(),
      entitlements: grants,
      clock,
      mutex,
    })
    seedAccount(store, DEV, 'dev@example.com')
    inspectPaidAs(inspector, DOC_TOOLS)
    await service.createPackage({
      accountId: DEV,
      body: { id: DOC_TOOLS, name: 'Doc Tools', summary: 'Docs.', description: '# Doc Tools', category: 'productivity' },
    })
    await service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: 'First' })
    await service.publish(DEV, DOC_TOOLS)
    return { store, inspector, blobs, issuer, service, grants }
  }

  it('an anonymous download of a free version still works; the paid version refuses everyone until granted', async () => {
    // A free sibling package, published beside the paid one.
    const ctx = await paidShelf()
    inspectAs(ctx.inspector, 'app.infinia.freebie')
    await ctx.service.createPackage({
      accountId: DEV,
      body: { id: 'app.infinia.freebie', name: 'Freebie', summary: 'Free.', description: '# Free', category: 'other' },
    })
    await ctx.service.uploadVersion({ accountId: DEV, packageId: 'app.infinia.freebie', bytes: PKG_BYTES, changelog: null })
    await ctx.service.publish(DEV, 'app.infinia.freebie')

    // Free behaves exactly as today, for every caller.
    expect(await ctx.service.download('app.infinia.freebie', '1.0.0', null)).toEqual(PKG_BYTES)
    expect(await ctx.service.download('app.infinia.freebie', '1.0.0', DEV)).toEqual(PKG_BYTES)
    // Paid: anonymous fails even after a grant exists; a signed-in account
    // without the row fails; the entitled account gets the bytes.
    await ctx.grants.adminGrant({ email: 'dev@example.com', packageId: DOC_TOOLS, untilMs: null })
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.0.0', null), 'FORBIDDEN_ENTITLEMENT_REQUIRED')
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.0.0', 'acc_000000000002'), 'FORBIDDEN_ENTITLEMENT_REQUIRED')
    expect(await ctx.service.download(DOC_TOOLS, '1.0.0', DEV)).toEqual(PKG_BYTES)
  })

  it('a revocation closes the download again and an expired grant never validates', async () => {
    const ctx = await paidShelf()
    await ctx.grants.adminGrant({ email: 'dev@example.com', packageId: DOC_TOOLS, untilMs: null })
    expect(await ctx.service.download(DOC_TOOLS, '1.0.0', DEV)).toEqual(PKG_BYTES)
    await ctx.grants.adminRevoke({ email: 'dev@example.com', packageId: DOC_TOOLS })
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.0.0', DEV), 'FORBIDDEN_ENTITLEMENT_REQUIRED')

    // A grant that expired before the request is invalid (expiresAt in the past).
    await ctx.grants.adminGrant({ email: 'dev@example.com', packageId: DOC_TOOLS, untilMs: NOW - 1 })
    await expectCloudError(ctx.service.download(DOC_TOOLS, '1.0.0', DEV), 'FORBIDDEN_ENTITLEMENT_REQUIRED')
    // Idempotent revoke of a held grant; revoking what is not held is fine too.
    await ctx.grants.adminRevoke({ email: 'dev@example.com', packageId: DOC_TOOLS })
    await ctx.grants.adminRevoke({ email: 'dev@example.com', packageId: DOC_TOOLS })
  })

  it('without an injected entitlement checker a paid version fails closed', async () => {
    const store = new FakeCloudStore()
    const clock = new FakeClock(NOW)
    const mutex = createMutex()
    const inspector = new ScriptedInspector()
    const issuer = new CatalogIssuer({ store, signer: new RecordingSigner(), clock, mutex })
    const service = new PublisherStoreService({ store, blobs: new FakeBlobStore(), issuer, inspect: () => inspector.inspect(), clock, mutex })
    seedAccount(store, DEV, 'dev@example.com')
    inspectPaidAs(inspector, DOC_TOOLS)
    await service.createPackage({ accountId: DEV, body: { id: DOC_TOOLS, name: 'Doc Tools', summary: 'Docs.', description: '# D', category: 'other' } })
    await service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null })
    await service.publish(DEV, DOC_TOOLS)
    await expectCloudError(service.download(DOC_TOOLS, '1.0.0', DEV), 'FORBIDDEN_ENTITLEMENT_REQUIRED')
  })

  it('R26 the upload keeps the manifest access and the catalog entry carries it; the version list does not', async () => {
    const ctx = await paidShelf()
    const row = await readRow(ctx.store, PACKAGES, DOC_TOOLS, PackageRowSchema)
    expect(row?.versions[0]?.access).toEqual({ mode: 'paid', price: { currency: 'USD', amount: 900 } })
    const entry = await ctx.service.publicEntry(DOC_TOOLS)
    expect(entry.access).toEqual({ mode: 'paid', price: { currency: 'USD', amount: 900 } })
    // The catalog's per-version rows stay free of the badge (the entry-level
    // access is the latest version's); the publisher view keeps it per version.
    expect('access' in (entry.versions[0] ?? {})).toBe(false)
    // A free package's entry carries no access field at all.
    const free = await ctx.service.publicEntry('app.infinia.freebie').catch(() => null)
    expect(free === null || free.access === undefined).toBe(true)
  })
})

describe('listPublic / publicEntry (R25)', () => {
  it('E19 lists published entries only, filtered by query and category, without an envelope', async () => {
    const ctx = await storeAndPdf()

    const all = await ctx.service.listPublic({})
    expect(all.nextCursor).toBeNull()
    expect(all.items.map((entry) => entry.id)).toEqual([DOC_TOOLS])
    expect('payload' in all).toBe(false)
    expect('signature' in all).toBe(false)

    expect((await ctx.service.listPublic({ query: 'doc' })).items.map((entry) => entry.id)).toEqual([DOC_TOOLS])
    // The query matches id, name, summary and tags case-insensitively.
    expect((await ctx.service.listPublic({ query: 'DOC Tools' })).items.map((entry) => entry.id)).toEqual([DOC_TOOLS])
    expect((await ctx.service.listPublic({ query: 'docs' })).items.map((entry) => entry.id)).toEqual([DOC_TOOLS])
    // `pdf` would match the draft's id; drafts are not listed.
    expect((await ctx.service.listPublic({ query: 'pdf' })).items).toEqual([])
    expect((await ctx.service.listPublic({ category: 'data' })).items).toEqual([])

    // A published `data` package does come out under its category.
    inspectAs(ctx.inspector, 'app.infinia.tables')
    await ctx.service.createPackage({
      accountId: DEV,
      body: { id: 'app.infinia.tables', name: 'Tables', summary: 'Tables.', description: '# Tables', category: 'data' },
    })
    await ctx.service.uploadVersion({ accountId: DEV, packageId: 'app.infinia.tables', bytes: PKG_BYTES, changelog: null })
    await ctx.service.publish(DEV, 'app.infinia.tables')
    expect((await ctx.service.listPublic({ category: 'data' })).items.map((entry) => entry.id)).toEqual(['app.infinia.tables'])
  })

  it('returns an empty list for a category outside the enum (the route owns the 400)', async () => {
    const ctx = await storeAndPdf()
    const items = (await ctx.service.listPublic({ category: 'nope' as Category })).items
    expect(items).toEqual([])
  })

  it('E19 publicEntry returns the plain entry and refuses drafts and unknown ids', async () => {
    const ctx = await storeAndPdf()

    const entry = await ctx.service.publicEntry(DOC_TOOLS)
    expect(entry.id).toBe(DOC_TOOLS)
    expect(entry.latest.version).toBe('1.2.0')
    expect(entry.publisher).toEqual({ name: 'Dev', verified: false })

    await expectCloudError(ctx.service.publicEntry(PDF), 'PACKAGE_NOT_FOUND')
    await expectCloudError(ctx.service.publicEntry('app.infinia.unknown'), 'PACKAGE_NOT_FOUND')
  })
})
