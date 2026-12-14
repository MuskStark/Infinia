import {
  Categories,
  type Category,
  type BlobStore,
  type CloudStore,
  type Clock,
  CreatePackageBodySchema,
  JsonValueSchema,
  type PackageInspection,
  type PackageInspector,
  type PackageStatus,
  type PackageVersion,
  type PublisherPackage,
  type PublisherPackageList,
  type StoreEntry,
  type StoreEntryList,
  UpdatePackageBodySchema,
} from '@infinia/v2-protocol'
import { z } from 'zod'

import { CloudError } from './errors.js'
import { type Mutex } from './mutex.js'
import {
  accountRowOf,
  buildCatalogDocument,
  CatalogIssuer,
  VERSION_COUNTS,
  versionCountsKey,
} from './catalog.js'
import { type AccountRow, PACKAGES, PackageRowSchema, type PackageRow, readRow } from './rows.js'

/**
 * The store domain service (specs/store S-12, cloud side): publisher packages,
 * version uploads, publish / yank state, counted downloads, the website's
 * plain catalog entries and the command-line admin actions. Pure domain — the
 * bytes leave through the `BlobStore`, the catalog signature through the
 * {@link CatalogIssuer}, and package parsing through the injected
 * `PackageInspector` port (specs/packages「检视」).
 */

/** Hard ceiling of one uploaded `.ipk` (specs/store R21: 20 MiB). */
export const PACKAGE_MAX_BYTES = 20 * 1024 * 1024

/**
 * The paid-download guard of specs/store R27 (〔2026-12-13 补 · 付费预留〕):
 * satisfied by the {@link EntitlementService}. Injected structurally so the
 * service stays decoupled; when absent, a `paid` version refuses downloads
 * (fail closed) — a cloud that cannot answer entitlement questions must not
 * give paid bytes away.
 */
export interface EntitlementChecker {
  hasValid(accountId: string, packageId: string): Promise<boolean>
}

export interface PublisherStoreServiceOptions {
  store: CloudStore
  blobs: BlobStore
  /** Also used by the host's signed-catalog route (`GET /store/catalog`). */
  issuer: CatalogIssuer
  /** Reads package bytes without touching the disk; injected at the composition root. */
  inspect: PackageInspector
  /** The paid-download guard (R27); `undefined` = fail closed for paid versions. */
  entitlements?: EntitlementChecker
  clock: Clock
  mutex: Mutex
}

/** The stored row as the publisher sees it: the two internal fields stay behind. */
function toPublisherPackage(row: PackageRow): PublisherPackage {
  return {
    id: row.id,
    name: row.name,
    summary: row.summary,
    description: row.description,
    category: row.category,
    iconEmoji: row.iconEmoji,
    tags: [...row.tags],
    homepage: row.homepage,
    repository: row.repository,
    status: row.status,
    downloads: row.downloads,
    versions: row.versions.map((version) => ({ ...version })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function invalidBody(error: z.ZodError): CloudError {
  const segment = error.issues[0]?.path[0]
  return new CloudError('INVALID_BODY', 'the request body does not match the schema', {
    details: { path: segment === undefined ? 'body' : String(segment) },
  })
}

/**
 * The publisher guards of specs/store R19, in order: the caller exists, may
 * publish, the package exists, the caller owns it. Admins are not exempt —
 * they are not the owner and cannot change someone else's package.
 */
async function requirePublisherPackage(
  store: CloudStore,
  accountId: string,
  packageId: string,
): Promise<PackageRow> {
  await requirePublisher(store, accountId)
  const row = await readRow(store, PACKAGES, packageId, PackageRowSchema)
  if (row === null) throw new CloudError('PACKAGE_NOT_FOUND', `no package ${packageId}`)
  if (row.ownerAccountId !== accountId) {
    throw new CloudError('FORBIDDEN_NOT_OWNER', `package ${packageId} belongs to another account`)
  }
  return row
}

/** The first two guards of R19 for routes without a package (e.g. creating one). */
async function requirePublisher(store: CloudStore, accountId: string): Promise<AccountRow> {
  const account = await accountRowOf(store, accountId)
  if (account === null) throw new CloudError('UNAUTHORIZED', `no account ${accountId}`)
  if (!account.isPublisher) throw new CloudError('FORBIDDEN_PUBLISHER_REQUIRED', 'publishing requires a publisher account')
  return account
}

async function readPackage(store: CloudStore, packageId: string): Promise<PackageRow> {
  const row = await readRow(store, PACKAGES, packageId, PackageRowSchema)
  if (row === null) throw new CloudError('PACKAGE_NOT_FOUND', `no package ${packageId}`)
  return row
}

/** An empty link arrives as `''` (the client's "clear the field"); stored as `null`. */
function linkOrNull(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value
}

function isoOf(clock: Clock): string {
  return new Date(clock.now()).toISOString()
}

export class PublisherStoreService {
  readonly issuer: CatalogIssuer
  private readonly store: CloudStore
  private readonly blobs: BlobStore
  private readonly inspect: PackageInspector
  private readonly entitlements: EntitlementChecker | undefined
  private readonly clock: Clock
  private readonly mutex: Mutex

  constructor(options: PublisherStoreServiceOptions) {
    this.store = options.store
    this.blobs = options.blobs
    this.issuer = options.issuer
    this.inspect = options.inspect
    this.entitlements = options.entitlements
    this.clock = options.clock
    this.mutex = options.mutex
  }

  // --- public catalog (specs/store R25) --------------------------------------

  /** The website's catalog page: plain entries, no envelope; ordering is R8's. */
  async listPublic(filter: { query?: string; category?: Category }): Promise<StoreEntryList> {
    // The route rejects an off-enum category with 400 INVALID_QUERY; a service
    // call that bypasses it simply matches nothing.
    if (filter.category !== undefined && !Categories.includes(filter.category)) {
      return { items: [], nextCursor: null }
    }
    const document = await buildCatalogDocument(this.store)
    const needle = filter.query?.toLowerCase()
    const items = document.packages.filter((entry) => {
      if (filter.category !== undefined && entry.category !== filter.category) return false
      if (needle === undefined) return true
      return (
        entry.id.toLowerCase().includes(needle) ||
        entry.name.toLowerCase().includes(needle) ||
        entry.summary.toLowerCase().includes(needle) ||
        entry.tags.some((tag) => tag.toLowerCase().includes(needle))
      )
    })
    return { items, nextCursor: null }
  }

  /** One plain entry; a draft or unknown id is the same "not found" (R25). */
  async publicEntry(packageId: string): Promise<StoreEntry> {
    const document = await buildCatalogDocument(this.store)
    const entry = document.packages.find((candidate) => candidate.id === packageId)
    if (entry === undefined) throw new CloudError('PACKAGE_NOT_FOUND', `no published package ${packageId}`)
    return entry
  }

  // --- download (specs/store R18, R27) ----------------------------------------

  /**
   * The package bytes of one unyanked version; every success counts +1.
   * A `paid` version (specs/store R27 〔2026-12-13 补 · 付费预留〕) requires the
   * signed-in account (`accountId`, `null` = anonymous) to hold a valid
   * entitlement, else 403 `FORBIDDEN_ENTITLEMENT_REQUIRED`; `free` versions
   * behave exactly as before for every caller.
   */
  async download(packageId: string, version: string, accountId: string | null = null): Promise<Uint8Array> {
    return this.mutex.run(async () => {
      const row = await readPackage(this.store, packageId)
      if (row.status !== 'published') throw new CloudError('PACKAGE_NOT_FOUND', `package ${packageId} is not published`)
      const versionRow = row.versions.find((candidate) => candidate.version === version)
      if (versionRow === undefined || versionRow.yanked) {
        throw new CloudError('VERSION_NOT_FOUND', `no downloadable version ${version} of ${packageId}`)
      }
      if (versionRow.access?.mode === 'paid') {
        const entitled =
          accountId !== null &&
          (await this.entitlements?.hasValid(accountId, packageId)) === true
        if (!entitled) {
          throw new CloudError('FORBIDDEN_ENTITLEMENT_REQUIRED', `version ${version} of ${packageId} requires an entitlement`)
        }
      }
      const bytes = await this.blobs.get(`${packageId}/${version}.ipk`)
      if (bytes === null) throw new CloudError('UPSTREAM_STORE_FAILED', `the blob of ${packageId} ${version} is missing`)
      const next: PackageRow = {
        ...row,
        downloads: row.downloads + 1,
        versionDownloads: { ...row.versionDownloads, [version]: (row.versionDownloads[version] ?? 0) + 1 },
      }
      await this.store.put(PACKAGES, packageId, JsonValueSchema.parse(next), row.ownerAccountId)
      return bytes
    })
  }

  // --- publisher packages (specs/store R20, R21, R22) ------------------------

  async createPackage(input: { accountId: string; body: unknown }): Promise<PublisherPackage> {
    await requirePublisher(this.store, input.accountId)
    const body = CreatePackageBodySchema.safeParse(input.body)
    if (!body.success) throw invalidBody(body.error)
    const now = isoOf(this.clock)
    const row: PackageRow = {
      id: body.data.id,
      name: body.data.name,
      summary: body.data.summary,
      description: body.data.description,
      category: body.data.category,
      iconEmoji: body.data.iconEmoji ?? null,
      tags: body.data.tags ?? [],
      homepage: linkOrNull(body.data.homepage),
      repository: linkOrNull(body.data.repository),
      status: 'draft',
      downloads: 0,
      versions: [],
      createdAt: now,
      updatedAt: now,
      ownerAccountId: input.accountId,
      versionDownloads: {},
    }
    // `insert` is the uniqueness mechanism: a taken id leaves the original alone.
    if (!(await this.store.insert(PACKAGES, row.id, JsonValueSchema.parse(row), row.ownerAccountId))) {
      throw new CloudError('PACKAGE_CONFLICT', `package id ${row.id} is already taken`)
    }
    return toPublisherPackage(row)
  }

  async updatePackage(input: { accountId: string; packageId: string; body: unknown }): Promise<PublisherPackage> {
    const row = await requirePublisherPackage(this.store, input.accountId, input.packageId)
    const body = UpdatePackageBodySchema.safeParse(input.body)
    if (!body.success) throw invalidBody(body.error)
    // A suspended package may still be edited; everything else about it cannot change.
    const next: PackageRow = { ...row, updatedAt: isoOf(this.clock) }
    if (body.data.name !== undefined) next.name = body.data.name
    if (body.data.summary !== undefined) next.summary = body.data.summary
    if (body.data.description !== undefined) next.description = body.data.description
    if (body.data.category !== undefined) next.category = body.data.category
    if (body.data.iconEmoji !== undefined) next.iconEmoji = linkOrNull(body.data.iconEmoji)
    if (body.data.tags !== undefined) next.tags = body.data.tags
    if (body.data.homepage !== undefined) next.homepage = linkOrNull(body.data.homepage)
    if (body.data.repository !== undefined) next.repository = linkOrNull(body.data.repository)
    await this.store.put(PACKAGES, next.id, JsonValueSchema.parse(next), next.ownerAccountId)
    return toPublisherPackage(next)
  }

  async listPublisherPackages(accountId: string): Promise<PublisherPackageList> {
    await requirePublisher(this.store, accountId)
    const docs = await this.store.find(PACKAGES, accountId)
    const items: PublisherPackage[] = []
    for (const doc of docs) {
      const row = PackageRowSchema.safeParse(doc.value)
      if (row.success) items.push(toPublisherPackage(row.data))
    }
    return { items, nextCursor: null }
  }

  async uploadVersion(input: {
    accountId: string
    packageId: string
    bytes: Uint8Array
    changelog: string | null
  }): Promise<PackageVersion> {
    return this.mutex.run(async () => {
      const row = await requirePublisherPackage(this.store, input.accountId, input.packageId)
      if (row.status === 'suspended') {
        throw new CloudError('PACKAGE_SUSPENDED', `package ${row.id} is suspended`)
      }
      if (input.bytes.byteLength > PACKAGE_MAX_BYTES) {
        throw new CloudError('PAYLOAD_TOO_LARGE', 'the package exceeds 20 MiB')
      }
      let inspection: PackageInspection
      try {
        inspection = await this.inspect(input.bytes)
      } catch (error) {
        const reason = (error as { reason?: unknown }).reason
        throw new CloudError('UNPROCESSABLE_PACKAGE_INVALID', 'the package bytes are not a valid plugin package', {
          details: { reason: typeof reason === 'string' && reason !== '' ? reason : 'MANIFEST' },
        })
      }
      if (inspection.manifest.id !== row.id) {
        throw new CloudError('UNPROCESSABLE_PACKAGE_INVALID', 'the manifest id does not match the package', {
          details: { reason: 'MANIFEST' },
        })
      }
      const version = inspection.manifest.version
      // A yanked version still holds its number (specs/store R21).
      if (row.versions.some((candidate) => candidate.version === version)) {
        throw new CloudError('PACKAGE_VERSION_CONFLICT', `version ${version} of ${row.id} already exists`)
      }
      await this.blobs.put(`${row.id}/${version}.ipk`, input.bytes)
      const now = isoOf(this.clock)
      const versionRow: PackageVersion = {
        version,
        changelog: input.changelog,
        sha256: inspection.sha256,
        size: inspection.size,
        permissions: [...inspection.permissions],
        // The manifest's paid reservation travels with the version row so the
        // download enforcement and the catalog entry can read it (R26).
        ...(inspection.manifest.access !== undefined ? { access: inspection.manifest.access } : {}),
        yanked: false,
        createdAt: now,
      }
      const next: PackageRow = { ...row, versions: [...row.versions, versionRow], updatedAt: now }
      await this.store.put(PACKAGES, next.id, JsonValueSchema.parse(next), next.ownerAccountId)
      await this.store.put(
        VERSION_COUNTS,
        versionCountsKey(row.id, version),
        JsonValueSchema.parse({ servers: inspection.servers.length, skills: inspection.skills.length }),
        row.id,
      )
      return versionRow
    })
  }

  async publish(accountId: string, packageId: string): Promise<PublisherPackage> {
    return this.mutateStatus(accountId, packageId, (row) => {
      if (row.status === 'suspended') return suspensionOf(row)
      if (!row.versions.some((version) => !version.yanked)) {
        return new CloudError('UNPROCESSABLE_PACKAGE_EMPTY', `package ${row.id} has no unyanked version`)
      }
      return 'published'
    })
  }

  async unpublish(accountId: string, packageId: string): Promise<PublisherPackage> {
    return this.mutateStatus(accountId, packageId, (row) => (row.status === 'suspended' ? suspensionOf(row) : 'draft'))
  }

  async yank(accountId: string, packageId: string, version: string): Promise<PublisherPackage> {
    return this.setYanked(accountId, packageId, version, true)
  }

  async unyank(accountId: string, packageId: string, version: string): Promise<PublisherPackage> {
    return this.setYanked(accountId, packageId, version, false)
  }

  private async setYanked(accountId: string, packageId: string, version: string, yanked: boolean): Promise<PublisherPackage> {
    return this.mutex.run(async () => {
      const row = await requirePublisherPackage(this.store, accountId, packageId)
      if (row.status === 'suspended') throw suspensionOf(row)
      if (!row.versions.some((candidate) => candidate.version === version)) {
        throw new CloudError('VERSION_NOT_FOUND', `no version ${version} of ${packageId}`)
      }
      const next: PackageRow = {
        ...row,
        versions: row.versions.map((candidate) => (candidate.version === version ? { ...candidate, yanked } : candidate)),
        updatedAt: isoOf(this.clock),
      }
      await this.store.put(PACKAGES, next.id, JsonValueSchema.parse(next), next.ownerAccountId)
      return toPublisherPackage(next)
    })
  }

  /** Shared shape of the status changes: guards, one field, `updatedAt`, stored. */
  private async mutateStatus(
    accountId: string,
    packageId: string,
    apply: (row: PackageRow) => PackageStatus | CloudError,
  ): Promise<PublisherPackage> {
    return this.mutex.run(async () => {
      const row = await requirePublisherPackage(this.store, accountId, packageId)
      const applied = apply(row)
      if (applied instanceof CloudError) throw applied
      const next: PackageRow = { ...row, status: applied, updatedAt: isoOf(this.clock) }
      await this.store.put(PACKAGES, next.id, JsonValueSchema.parse(next), next.ownerAccountId)
      return toPublisherPackage(next)
    })
  }

  // --- admin (specs/store R23; command line only) -----------------------------

  /** Every package with its status, owner email and download count, by id. */
  async adminList(): Promise<Array<{ id: string; status: PackageStatus; ownerEmail: string; downloads: number }>> {
    const items: Array<{ id: string; status: PackageStatus; ownerEmail: string; downloads: number }> = []
    for (const doc of await this.store.list(PACKAGES)) {
      const row = PackageRowSchema.safeParse(doc.value)
      if (!row.success) continue
      const owner = await accountRowOf(this.store, row.data.ownerAccountId)
      items.push({
        id: row.data.id,
        status: row.data.status,
        ownerEmail: owner?.email ?? '',
        downloads: row.data.downloads,
      })
    }
    return items
  }

  /** `infinia cloud admin suspend`: on the shelf or draft; idempotent. */
  async adminSuspend(packageId: string): Promise<PublisherPackage> {
    return this.mutateStatusAdmin(packageId, (row) => (row.status === 'suspended' ? row.status : 'suspended'))
  }

  /** `infinia cloud admin reinstate`: back to draft; other statuses stay. */
  async adminReinstate(packageId: string): Promise<PublisherPackage> {
    return this.mutateStatusAdmin(packageId, (row) => (row.status === 'suspended' ? 'draft' : row.status))
  }

  private async mutateStatusAdmin(
    packageId: string,
    apply: (row: PackageRow) => PackageStatus,
  ): Promise<PublisherPackage> {
    return this.mutex.run(async () => {
      const row = await readPackage(this.store, packageId)
      const status = apply(row)
      // An idempotent repeat changes nothing and does not touch `updatedAt`.
      if (status === row.status) return toPublisherPackage(row)
      const next: PackageRow = { ...row, status, updatedAt: isoOf(this.clock) }
      await this.store.put(PACKAGES, next.id, JsonValueSchema.parse(next), next.ownerAccountId)
      return toPublisherPackage(next)
    })
  }
}

function suspensionOf(row: PackageRow): CloudError {
  return new CloudError('PACKAGE_SUSPENDED', `package ${row.id} is suspended`)
}
