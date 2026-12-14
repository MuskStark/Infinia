import { type CatalogDocument, FakeClock, JsonValueSchema, type PackageVersion, type Signer } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { buildCatalogDocument, CatalogIssuer, VERSION_COUNTS, versionCountsKey } from './catalog.js'
import { createMutex } from './mutex.js'
import {
  ACCOUNTS,
  type AccountRow,
  CATALOG_STATE,
  CATALOG_STATE_KEY,
  CatalogStateRowSchema,
  PACKAGES,
  PackageRowSchema,
  type PackageRow,
  readRow,
} from './rows.js'
import { sha256HexOfText } from './sha256.js'
import { FakeCloudStore } from './testing.js'

const NOW = 1_700_000_000_000
const ISO_NOW = new Date(NOW).toISOString()
const OWNER = 'acc_000000000001'
const STAFF = 'acc_000000000002'

/** Records the payload bytes it was asked to sign and returns a fixed value. */
class RecordingSigner implements Signer {
  readonly keyId = 'k_test0001'
  readonly signed: Uint8Array[] = []

  async sign(bytes: Uint8Array): Promise<string> {
    this.signed.push(bytes)
    return 'c2lnbmVk'
  }
}

function accountRow(id: string, email: string, overrides: Partial<AccountRow> = {}): AccountRow {
  return {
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
}

function seedAccount(store: FakeCloudStore, row: AccountRow): void {
  store.seed(ACCOUNTS, row.email, JsonValueSchema.parse(row), row.id)
}

function versionRow(version: string, overrides: Partial<PackageVersion> = {}): PackageVersion {
  return {
    version,
    changelog: null,
    sha256: 'a'.repeat(64),
    size: 1000,
    permissions: ['exec'],
    yanked: false,
    createdAt: ISO_NOW,
    ...overrides,
  }
}

function seedPackage(store: FakeCloudStore, id: string, overrides: Partial<PackageRow> = {}): void {
  const row: PackageRow = {
    id,
    name: 'Package',
    summary: 'A fixture package.',
    description: '# Package',
    category: 'other',
    iconEmoji: null,
    tags: [],
    homepage: null,
    repository: null,
    status: 'published',
    downloads: 0,
    versions: [versionRow('1.0.0')],
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ownerAccountId: OWNER,
    versionDownloads: {},
    ...overrides,
  }
  store.seed(PACKAGES, id, JsonValueSchema.parse(row), row.ownerAccountId)
}

async function updateRow(store: FakeCloudStore, id: string, mutate: (row: PackageRow) => PackageRow): Promise<void> {
  const row = await readRow(store, PACKAGES, id, PackageRowSchema)
  if (row === null) throw new Error(`fixture package ${id} is missing`)
  store.seed(PACKAGES, id, JsonValueSchema.parse(mutate(row)), row.ownerAccountId)
}

function makeIssuer(store: FakeCloudStore): { issuer: CatalogIssuer; signer: RecordingSigner; clock: FakeClock } {
  const clock = new FakeClock(NOW)
  const signer = new RecordingSigner()
  const issuer = new CatalogIssuer({ store, signer, clock, mutex: createMutex() })
  return { issuer, signer, clock }
}

function parsePayload(payload: string): CatalogDocument {
  return JSON.parse(payload) as CatalogDocument
}

describe('buildCatalogDocument (R15, R8)', () => {
  it('R15 keeps only published packages that still have an unyanked version', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.live', {})
    seedPackage(store, 'app.infinia.draft', { status: 'draft' })
    seedPackage(store, 'app.infinia.suspended', { status: 'suspended' })
    seedPackage(store, 'app.infinia.all-yanked', { versions: [versionRow('1.0.0', { yanked: true })] })

    const document = await buildCatalogDocument(store)
    expect(document.packages.map((entry) => entry.id)).toEqual(['app.infinia.live'])
    expect(document.version).toBe(1)
  })

  it('R15 derives publisher name and verified from the owner account', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedAccount(store, accountRow(STAFF, 'staff@example.com', { displayName: 'Staff', isAdmin: true }))
    seedPackage(store, 'app.infinia.dev-tool', {})
    seedPackage(store, 'app.infinia.staff-tool', { ownerAccountId: STAFF })

    const document = await buildCatalogDocument(store)
    const byId = new Map(document.packages.map((entry) => [entry.id, entry]))
    expect(byId.get('app.infinia.dev-tool')?.publisher).toEqual({ name: 'Dev', verified: false })
    expect(byId.get('app.infinia.staff-tool')?.publisher).toEqual({ name: 'Staff', verified: true })
  })

  it('R8 orders packages by downloads desc then id asc, versions newest first capped at 20', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.b', { downloads: 9 })
    seedPackage(store, 'app.infinia.c', { downloads: 5 })
    seedPackage(store, 'app.infinia.a', { downloads: 5 })
    seedPackage(store, 'app.infinia.many', {
      downloads: 1,
      versions: Array.from({ length: 22 }, (_, index) => versionRow(`2.0.${index}`)),
    })

    const document = await buildCatalogDocument(store)
    expect(document.packages.map((entry) => entry.id)).toEqual([
      'app.infinia.b',
      'app.infinia.a',
      'app.infinia.c',
      'app.infinia.many',
    ])
    const many = document.packages[3]
    expect(many?.versions).toHaveLength(20)
    expect(many?.versions[0]?.version).toBe('2.0.21')
    expect(many?.versions[19]?.version).toBe('2.0.2')
  })

  it('R15 latest is the highest unyanked version; yanked ones stay listed as yanked', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.x', { versions: [versionRow('1.0.0'), versionRow('2.0.0', { yanked: true })] })

    const entry = (await buildCatalogDocument(store)).packages[0]
    expect(entry?.latest.version).toBe('1.0.0')
    expect(entry?.versions.map((version) => ({ version: version.version, yanked: version.yanked }))).toEqual([
      { version: '2.0.0', yanked: true },
      { version: '1.0.0', yanked: false },
    ])
  })

  it('R15 reports the stored per-version server and skill counts on latest', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.counted', {})
    seedPackage(store, 'app.infinia.plain', {})
    store.seed(
      VERSION_COUNTS,
      versionCountsKey('app.infinia.counted', '1.0.0'),
      JsonValueSchema.parse({ servers: 2, skills: 1 }),
      'app.infinia.counted',
    )

    const byId = new Map((await buildCatalogDocument(store)).packages.map((entry) => [entry.id, entry]))
    expect(byId.get('app.infinia.counted')?.latest.servers).toBe(2)
    expect(byId.get('app.infinia.counted')?.latest.skills).toBe(1)
    // Without a stored count row the catalog stays schema-valid with zeros.
    expect(byId.get('app.infinia.plain')?.latest.servers).toBe(0)
    expect(byId.get('app.infinia.plain')?.latest.skills).toBe(0)
  })
})

describe('CatalogIssuer (R16)', () => {
  it('E14 issues seq 1 for a draft-only store and seq 2 once the package is published', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.doc-tools', { status: 'draft', name: 'Doc Tools' })
    const { issuer, clock } = makeIssuer(store)

    const first = await issuer.issue()
    expect(first.changed).toBe(true)
    const firstDoc = parsePayload(first.payload)
    expect(firstDoc.seq).toBe(1)
    expect(firstDoc.generatedAt).toBe(ISO_NOW)
    expect(firstDoc.packages).toEqual([])

    clock.advance(1_000)
    await updateRow(store, 'app.infinia.doc-tools', (row) => ({ ...row, status: 'published' }))
    const second = await issuer.issue()
    expect(second.changed).toBe(true)
    const secondDoc = parsePayload(second.payload)
    expect(secondDoc.seq).toBe(2)
    expect(secondDoc.generatedAt).toBe(new Date(NOW + 1_000).toISOString())
    expect(secondDoc.packages).toHaveLength(1)
    expect(secondDoc.packages[0]).toMatchObject({
      id: 'app.infinia.doc-tools',
      publisher: { name: 'Dev', verified: false },
      latest: { version: '1.0.0' },
      downloads: 0,
    })

    // The state row carries the seq, the signed payload and the generation time.
    const state = await readRow(store, CATALOG_STATE, CATALOG_STATE_KEY, CatalogStateRowSchema)
    expect(state).toEqual({ seq: 2, lastPayload: second.payload, generatedAt: secondDoc.generatedAt })
  })

  it('R16 keeps the seq and the payload byte-identical while the content is unchanged', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.steady', {})
    const { issuer, clock } = makeIssuer(store)

    const first = await issuer.issue()
    expect(first.changed).toBe(true)
    clock.advance(60_000)
    const again = await issuer.issue()
    expect(again.changed).toBe(false)
    expect(again.payload).toBe(first.payload)
    expect(parsePayload(again.payload).seq).toBe(1)
    expect(again.etag).toBe(first.etag)
    // The stored generation time did not move, which is what keeps the payload stable.
    const state = await readRow(store, CATALOG_STATE, CATALOG_STATE_KEY, CatalogStateRowSchema)
    expect(state?.generatedAt).toBe(ISO_NOW)
  })

  it('R16 signs the payload bytes and quotes the SHA-256 as the ETag', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.signed', {})
    const { issuer, signer } = makeIssuer(store)

    const envelope = await issuer.issue()
    expect(signer.signed).toHaveLength(1)
    expect(new TextDecoder().decode(signer.signed[0])).toBe(envelope.payload)
    expect(envelope.signature).toEqual({ algorithm: 'Ed25519', keyId: 'k_test0001', value: 'c2lnbmVk' })
    expect(envelope.etag).toBe(`"${await sha256HexOfText(envelope.payload)}"`)
  })

  it('E17 reflects download counts and hides a package whose versions are all yanked', async () => {
    const store = new FakeCloudStore()
    seedAccount(store, accountRow(OWNER, 'dev@example.com'))
    seedPackage(store, 'app.infinia.doc-tools', {})
    const { issuer } = makeIssuer(store)
    expect(parsePayload((await issuer.issue()).payload).seq).toBe(1)

    // What `PublisherStoreService.download` writes: two counted downloads.
    await updateRow(store, 'app.infinia.doc-tools', (row) => ({
      ...row,
      downloads: 2,
      versionDownloads: { '1.0.0': 2 },
    }))
    const counted = await issuer.issue()
    expect(counted.changed).toBe(true)
    const countedDoc = parsePayload(counted.payload)
    expect(countedDoc.seq).toBe(2)
    expect(countedDoc.packages[0]?.downloads).toBe(2)

    await updateRow(store, 'app.infinia.doc-tools', (row) => ({
      ...row,
      versions: row.versions.map((version) => ({ ...version, yanked: true })),
    }))
    const yanked = await issuer.issue()
    expect(parsePayload(yanked.payload).packages).toEqual([])

    await updateRow(store, 'app.infinia.doc-tools', (row) => ({
      ...row,
      versions: row.versions.map((version) => ({ ...version, yanked: false })),
    }))
    const restored = parsePayload((await issuer.issue()).payload)
    expect(restored.seq).toBe(4)
    expect(restored.packages).toHaveLength(1)
  })
})
