import {
  type BlobStore,
  FakeClock,
  JsonValueSchema,
  type PackageInspection,
  type PublisherPackage,
  type Signer,
} from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { CatalogIssuer, VERSION_COUNTS, versionCountsKey } from './catalog.js'
import { createMutex } from './mutex.js'
import { ACCOUNTS, type AccountRow, PACKAGES, PackageRowSchema, type PackageRow, readRow } from './rows.js'
import { FakeCloudStore } from './testing.js'
import { PACKAGE_MAX_BYTES, PublisherStoreService } from './store-service.js'

const NOW = 1_700_000_000_000
const ISO_NOW = new Date(NOW).toISOString()
const DEV = 'acc_000000000001'
const OTHER = 'acc_000000000002'
const CONSUMER = 'acc_000000000003'
const DOC_TOOLS = 'app.infinia.doc-tools'
const CREATE_BODY = { id: DOC_TOOLS, name: 'Doc Tools', summary: 'Docs.', description: '# Doc Tools', category: 'productivity' }
const PKG_BYTES = new Uint8Array([0x69, 0x70, 0x6b, 0x21])

/** The inspection the fake inspector hands back unless a test overrides it. */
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

/** Fake PackageInspector: returns a scripted inspection or throws a scripted error. */
class ScriptedInspector {
  result: PackageInspection = structuredClone(DEFAULT_INSPECTION)
  failWith: (Error & { reason?: string }) | undefined
  calls = 0

  async inspect(bytes: Uint8Array): Promise<PackageInspection> {
    this.calls += 1
    void bytes
    if (this.failWith !== undefined) throw this.failWith
    return structuredClone(this.result)
  }
}

/** Makes the fake inspector hand back an inspection for another package id / version. */
function inspectAs(inspector: ScriptedInspector, id: string, version = '1.2.0'): void {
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

interface ServiceContext {
  store: FakeCloudStore
  clock: FakeClock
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
  const service = new PublisherStoreService({ store, blobs, issuer, inspect: (bytes) => inspector.inspect(bytes), clock, mutex })
  return { store, clock, inspector, blobs, issuer, service }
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

async function expectCloudError(
  promise: Promise<unknown>,
  code: string,
  details?: Record<string, string | number>,
): Promise<void> {
  await expect(promise).rejects.toMatchObject(details === undefined ? { code } : { code, details })
}

/** A publisher account, a created package, one uploaded version, published. */
async function publishedDocTools(): Promise<ServiceContext> {
  const ctx = makeService()
  seedAccount(ctx.store, DEV, 'dev@example.com')
  await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY } })
  await ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: 'First' })
  await ctx.service.publish(DEV, DOC_TOOLS)
  return ctx
}

describe('createPackage (R20)', () => {
  it('E14 creates a draft with the protocol defaults and no internal fields', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')

    const created: PublisherPackage = await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY } })
    expect(created).toEqual({
      id: DOC_TOOLS,
      name: 'Doc Tools',
      summary: 'Docs.',
      description: '# Doc Tools',
      category: 'productivity',
      iconEmoji: null,
      tags: [],
      homepage: null,
      repository: null,
      status: 'draft',
      downloads: 0,
      versions: [],
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })
    expect('ownerAccountId' in created).toBe(false)
    expect('versionDownloads' in created).toBe(false)
  })

  it('E15 refuses a taken id with PACKAGE_CONFLICT and leaves the original untouched', async () => {
    const ctx = await publishedDocTools()
    seedAccount(ctx.store, OTHER, 'other@example.com')

    await expectCloudError(ctx.service.createPackage({ accountId: OTHER, body: { ...CREATE_BODY } }), 'PACKAGE_CONFLICT')
    const row = await readRow(ctx.store, PACKAGES, DOC_TOOLS, PackageRowSchema)
    expect(row?.versions).toHaveLength(1)
    expect(row?.ownerAccountId).toBe(DEV)
  })

  it('E15 refuses a non-publisher with FORBIDDEN_PUBLISHER_REQUIRED and an unknown account with UNAUTHORIZED', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')
    seedAccount(ctx.store, CONSUMER, 'reader@example.com', { isPublisher: false })

    await expectCloudError(
      ctx.service.createPackage({ accountId: CONSUMER, body: { ...CREATE_BODY } }),
      'FORBIDDEN_PUBLISHER_REQUIRED',
    )
    await expectCloudError(
      ctx.service.createPackage({ accountId: 'acc_ffffffffffff', body: { ...CREATE_BODY } }),
      'UNAUTHORIZED',
    )
  })

  it('rejects a body that fails the schema with INVALID_BODY and the offending field path', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')

    await expectCloudError(
      ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY, id: 'not-an-infinia-id' } }),
      'INVALID_BODY',
      { path: 'id' },
    )
    await expectCloudError(
      ctx.service.createPackage({ accountId: DEV, body: { id: DOC_TOOLS, name: 'Doc Tools' } }),
      'INVALID_BODY',
      { path: 'summary' },
    )
  })
})

describe('updatePackage (R19)', () => {
  it('refuses a non-owner, a non-publisher and a missing package', async () => {
    const ctx = await publishedDocTools()
    seedAccount(ctx.store, OTHER, 'other@example.com')
    seedAccount(ctx.store, CONSUMER, 'reader@example.com', { isPublisher: false })

    await expectCloudError(
      ctx.service.updatePackage({ accountId: OTHER, packageId: DOC_TOOLS, body: { name: 'Hijacked' } }),
      'FORBIDDEN_NOT_OWNER',
    )
    await expectCloudError(
      ctx.service.updatePackage({ accountId: CONSUMER, packageId: DOC_TOOLS, body: { name: 'Hijacked' } }),
      'FORBIDDEN_PUBLISHER_REQUIRED',
    )
    await expectCloudError(
      ctx.service.updatePackage({ accountId: DEV, packageId: 'app.infinia.unknown', body: { name: 'X' } }),
      'PACKAGE_NOT_FOUND',
    )
  })

  it('applies the given fields, maps empty links to null and refreshes updatedAt', async () => {
    const ctx = await publishedDocTools()
    ctx.clock.advance(1_000)

    const updated = await ctx.service.updatePackage({
      accountId: DEV,
      packageId: DOC_TOOLS,
      body: { name: 'Doc Tools Pro', homepage: '', repository: 'https://example.com/doc-tools', tags: ['docs'] },
    })
    expect(updated.name).toBe('Doc Tools Pro')
    expect(updated.homepage).toBeNull()
    expect(updated.repository).toBe('https://example.com/doc-tools')
    expect(updated.tags).toEqual(['docs'])
    expect(updated.summary).toBe('Docs.')
    expect(updated.updatedAt).toBe(new Date(NOW + 1_000).toISOString())
  })

  it('an empty icon clears the emoji, the way empty links do', async () => {
    const ctx = await publishedDocTools()

    const withIcon = await ctx.service.updatePackage({ accountId: DEV, packageId: DOC_TOOLS, body: { iconEmoji: '📘' } })
    expect(withIcon.iconEmoji).toBe('📘')
    const cleared = await ctx.service.updatePackage({ accountId: DEV, packageId: DOC_TOOLS, body: { iconEmoji: '' } })
    expect(cleared.iconEmoji).toBeNull()
  })

  it('rejects a schema-failing body with INVALID_BODY and the field path', async () => {
    const ctx = await publishedDocTools()

    await expectCloudError(
      ctx.service.updatePackage({ accountId: DEV, packageId: DOC_TOOLS, body: { name: '   ' } }),
      'INVALID_BODY',
      { path: 'name' },
    )
    // The all-fields-absent refinement has no field to point at.
    await expectCloudError(
      ctx.service.updatePackage({ accountId: DEV, packageId: DOC_TOOLS, body: {} }),
      'INVALID_BODY',
      { path: 'body' },
    )
  })
})

describe('listPublisherPackages (R19)', () => {
  it('lists only the caller packages, sorted by id', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')
    seedAccount(ctx.store, OTHER, 'other@example.com')
    await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY } })
    inspectAs(ctx.inspector, 'app.infinia.awl', '0.1.0')
    await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY, id: 'app.infinia.awl', name: 'Awl' } })
    await ctx.service.createPackage({ accountId: OTHER, body: { ...CREATE_BODY, id: 'app.infinia.zed', name: 'Zed' } })

    const list = await ctx.service.listPublisherPackages(DEV)
    expect(list.nextCursor).toBeNull()
    expect(list.items.map((entry) => entry.id)).toEqual(['app.infinia.awl', DOC_TOOLS])
  })

  it('refuses a non-publisher with FORBIDDEN_PUBLISHER_REQUIRED', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, CONSUMER, 'reader@example.com', { isPublisher: false })
    await expectCloudError(ctx.service.listPublisherPackages(CONSUMER), 'FORBIDDEN_PUBLISHER_REQUIRED')
  })
})

describe('uploadVersion (R21)', () => {
  it('E14 stores the bytes and appends the version row', async () => {
    const ctx = await publishedDocTools()
    const row = await readRow(ctx.store, PACKAGES, DOC_TOOLS, PackageRowSchema)
    expect(row?.versions).toEqual([
      {
        version: '1.2.0',
        changelog: 'First',
        sha256: 'a'.repeat(64),
        size: 1234,
        permissions: ['exec', 'network'],
        yanked: false,
        createdAt: ISO_NOW,
      },
    ])
    expect(row?.updatedAt).toBe(ISO_NOW)
    expect(ctx.blobs.files.get(`${DOC_TOOLS}/1.2.0.ipk`)).toEqual(PKG_BYTES)
    expect(await ctx.store.get(VERSION_COUNTS, versionCountsKey(DOC_TOOLS, '1.2.0'))).toEqual({ servers: 1, skills: 1 })
  })

  it('E15 refuses a repeat upload of the same version, even a yanked one', async () => {
    const ctx = await publishedDocTools()

    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'PACKAGE_VERSION_CONFLICT',
    )
    await ctx.service.yank(DEV, DOC_TOOLS, '1.2.0')
    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'PACKAGE_VERSION_CONFLICT',
    )
  })

  it('E15 refuses another publisher with FORBIDDEN_NOT_OWNER', async () => {
    const ctx = await publishedDocTools()
    seedAccount(ctx.store, OTHER, 'other@example.com')

    await expectCloudError(
      ctx.service.uploadVersion({ accountId: OTHER, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'FORBIDDEN_NOT_OWNER',
    )
  })

  it('E16 carries the inspector reason for unreadable bytes and MANIFEST otherwise', async () => {
    const ctx = await publishedDocTools()

    ctx.inspector.failWith = Object.assign(new Error('not an archive'), { reason: 'ARCHIVE' })
    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'UNPROCESSABLE_PACKAGE_INVALID',
      { reason: 'ARCHIVE' },
    )

    ctx.inspector.failWith = new Error('no reason attached')
    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'UNPROCESSABLE_PACKAGE_INVALID',
      { reason: 'MANIFEST' },
    )

    ctx.inspector.failWith = undefined
    inspectAs(ctx.inspector, 'app.infinia.other')
    await expectCloudError(
      ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null }),
      'UNPROCESSABLE_PACKAGE_INVALID',
      { reason: 'MANIFEST' },
    )
  })

  it('refuses more than 20 MiB with PAYLOAD_TOO_LARGE before inspecting', async () => {
    const ctx = await publishedDocTools()

    await expectCloudError(
      ctx.service.uploadVersion({
        accountId: DEV,
        packageId: DOC_TOOLS,
        bytes: new Uint8Array(PACKAGE_MAX_BYTES + 1),
        changelog: null,
      }),
      'PAYLOAD_TOO_LARGE',
    )
    // Only the fixture upload reached the inspector; the oversized bytes never did.
    expect(ctx.inspector.calls).toBe(1)
  })

  it('stores a null changelog as null', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')
    await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY } })

    const version = await ctx.service.uploadVersion({ accountId: DEV, packageId: DOC_TOOLS, bytes: PKG_BYTES, changelog: null })
    expect(version.changelog).toBeNull()
    expect(version.version).toBe('1.2.0')
    expect(version.sha256).toBe('a'.repeat(64))
    expect(version.size).toBe(1234)
  })
})

describe('publish / unpublish (R22)', () => {
  it('E16 refuses to publish a package without an unyanked version', async () => {
    const ctx = makeService()
    seedAccount(ctx.store, DEV, 'dev@example.com')
    await ctx.service.createPackage({ accountId: DEV, body: { ...CREATE_BODY } })

    await expectCloudError(ctx.service.publish(DEV, DOC_TOOLS), 'UNPROCESSABLE_PACKAGE_EMPTY')
  })

  it('E14 publishes and unpublishes, both idempotent', async () => {
    const ctx = await publishedDocTools()

    expect((await ctx.service.publish(DEV, DOC_TOOLS)).status).toBe('published')
    expect((await ctx.service.publish(DEV, DOC_TOOLS)).status).toBe('published')
    expect((await ctx.service.unpublish(DEV, DOC_TOOLS)).status).toBe('draft')
    expect((await ctx.service.unpublish(DEV, DOC_TOOLS)).status).toBe('draft')
    const row = await readRow(ctx.store, PACKAGES, DOC_TOOLS, PackageRowSchema)
    expect(row?.status).toBe('draft')
  })
})
