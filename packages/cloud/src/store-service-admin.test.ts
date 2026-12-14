import {
  type BlobStore,
  type CatalogDocument,
  FakeClock,
  JsonValueSchema,
  type PackageInspection,
  type Signer,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { CatalogIssuer } from './catalog.js'
import { createMutex } from './mutex.js'
import { ACCOUNTS, type AccountRow, PACKAGES, PackageRowSchema, type PackageRow, readRow } from './rows.js'
import { FakeCloudStore } from './testing.js'
import { PublisherStoreService } from './store-service.js'

const NOW = 1_700_000_000_000
const ISO_NOW = new Date(NOW).toISOString()
const DEV = 'acc_000000000001'
const DOC_TOOLS = 'app.infinia.doc-tools'
const AWL = 'app.infinia.awl'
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

function inspectAs(inspector: ScriptedInspector, id: string, version = '0.1.0'): void {
  inspector.result = { ...structuredClone(DEFAULT_INSPECTION), manifest: { ...DEFAULT_INSPECTION.manifest, id, version } }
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

function makeService(): { store: FakeCloudStore; inspector: ScriptedInspector; issuer: CatalogIssuer; service: PublisherStoreService } {
  const store = new FakeCloudStore()
  const clock = new FakeClock(NOW)
  const mutex = createMutex()
  const inspector = new ScriptedInspector()
  const issuer = new CatalogIssuer({ store, signer: new RecordingSigner(), clock, mutex })
  const service = new PublisherStoreService({ store, blobs: new FakeBlobStore(), issuer, inspect: () => inspector.inspect(), clock, mutex })
  return { store, inspector, issuer, service }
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

async function updateRow(store: FakeCloudStore, id: string, mutate: (row: PackageRow) => PackageRow): Promise<void> {
  const row = await readRow(store, PACKAGES, id, PackageRowSchema)
  if (row === null) throw new Error(`fixture package ${id} is missing`)
  store.seed(PACKAGES, id, JsonValueSchema.parse(mutate(row)), row.ownerAccountId)
}

/** A publisher account and two published packages: Doc Tools (with a version) and Awl. */
async function twoPublishedPackages(): Promise<ReturnType<typeof makeService>> {
  const ctx = makeService()
  seedAccount(ctx.store, DEV, 'dev@example.com')
  await ctx.service.createPackage({
    accountId: DEV,
    body: { id: DOC_TOOLS, name: 'Doc Tools', summary: 'Docs.', description: '# Doc Tools', category: 'productivity' },
  })
  await ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: 'First' })
  await ctx.service.publish(DEV, DOC_TOOLS)
  inspectAs(ctx.inspector, AWL)
  await ctx.service.createPackage({
    accountId: DEV,
    body: { id: AWL, name: 'Awl', summary: 'Awls.', description: '# Awl', category: 'developer-tools' },
  })
  await ctx.service.uploadVersion({ accountId: DEV, packageId: AWL, bytes: PKG_BYTES, changelog: null })
  await ctx.service.publish(DEV, AWL)
  return ctx
}

describe('adminSuspend / adminReinstate (R23)', () => {
  it('E18 suspension stops publish, upload, unpublish and yank, and hides the package; reinstating restores it', async () => {
    const ctx = await twoPublishedPackages()

    expect((await ctx.service.adminSuspend(DOC_TOOLS)).status).toBe('suspended')
    await expectCloudError(ctx.service.publish(DEV, DOC_TOOLS), 'PACKAGE_SUSPENDED')
    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'PACKAGE_SUSPENDED',
    )
    await expectCloudError(ctx.service.unpublish(DEV, DOC_TOOLS), 'PACKAGE_SUSPENDED')
    await expectCloudError(ctx.service.yank(DEV, DOC_TOOLS, '1.2.0'), 'PACKAGE_SUSPENDED')
    await expectCloudError(ctx.service.unyank(DEV, DOC_TOOLS, '1.2.0'), 'PACKAGE_SUSPENDED')
    // The catalog's next request no longer contains it; the other package stays.
    expect(parsePayload((await ctx.issuer.issue()).payload).packages.map((entry) => entry.id)).toEqual([AWL])

    expect((await ctx.service.adminReinstate(DOC_TOOLS)).status).toBe('draft')
    expect((await ctx.service.publish(DEV, DOC_TOOLS)).status).toBe('published')
    expect(parsePayload((await ctx.issuer.issue()).payload).packages).toHaveLength(2)
  })

  it('E18 adminList reports every package with id, status, owner email and downloads, sorted by id', async () => {
    const ctx = await twoPublishedPackages()
    await updateRow(ctx.store, AWL, (row) => ({ ...row, downloads: 7 }))

    const list = await ctx.service.adminList()
    expect(list).toEqual([
      { id: AWL, status: 'published', ownerEmail: 'dev@example.com', downloads: 7 },
      { id: DOC_TOOLS, status: 'published', ownerEmail: 'dev@example.com', downloads: 0 },
    ])
  })

  it('refuses unknown packages and is idempotent', async () => {
    const ctx = await twoPublishedPackages()

    await expectCloudError(ctx.service.adminSuspend('app.infinia.unknown'), 'PACKAGE_NOT_FOUND')
    await expectCloudError(ctx.service.adminReinstate('app.infinia.unknown'), 'PACKAGE_NOT_FOUND')
    expect((await ctx.service.adminSuspend(DOC_TOOLS)).status).toBe('suspended')
    expect((await ctx.service.adminSuspend(DOC_TOOLS)).status).toBe('suspended')
    // Reinstate only moves a suspended package; a published one stays as it is.
    expect((await ctx.service.adminReinstate(AWL)).status).toBe('published')
  })

  it('a suspended package still accepts profile edits', async () => {
    const ctx = await twoPublishedPackages()
    await ctx.service.adminSuspend(DOC_TOOLS)

    const updated = await ctx.service.updatePackage({ accountId: DEV, packageId: DOC_TOOLS, body: { name: 'Renamed' } })
    expect(updated.name).toBe('Renamed')
    expect(updated.status).toBe('suspended')
  })
})
