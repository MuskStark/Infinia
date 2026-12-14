import { z } from 'zod'

/**
 * Store resources (specs/store S-12). Two surfaces: the signed catalog the
 * app reads (and verifies) and the plain entries the website reads, plus the
 * install ledger the local host keeps and the publisher resources of the
 * cloud API.
 */

/** Plugin package id (D-5, specs/cli V4): `app.infinia.` + lowercase slug. */
export const PackageIdSchema = z.string().regex(/^app\.infinia\.[a-z0-9][a-z0-9-]{0,62}$/)
export type PackageId = z.infer<typeof PackageIdSchema>

/** Account id: `acc_` + 12 lowercase hex digits (defined here so store.ts
 * stays import-cycle-free; specs/account re-exports the same schema). */
export const AccountIdSchema = z.string().regex(/^acc_[0-9a-f]{12}$/)

/** SemVer, three segments (specs/cli V6). */
export const PackageVersionStringSchema = z.string().regex(/^\d+\.\d+\.\d+$/)

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const HttpsUrlSchema = z.string().regex(/^https:\/\/\S+$/).max(2048)
const NullableHttpsUrl = HttpsUrlSchema.nullable()

export const PermissionSchema = z.enum(['exec', 'network'])
export type Permission = z.infer<typeof PermissionSchema>

/**
 * Paid-access reservation (specs/packages R20, specs/store R26–R27): the
 * optional `access` object of a manifest and of the stored/cataloged version
 * derived from it. Absent everywhere = a free package. No payment
 * integration exists — this shape only reserves the wire and storage format
 * so a future paid release is not a breaking change.
 */
export const PackageAccessModes = ['free', 'paid'] as const
export const PackageAccessPriceSchema = z.strictObject({
  /** ISO 4217 alphabetic code, uppercase. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Non-negative integer count of minor currency units. */
  amount: z.number().int().nonnegative(),
})
export type PackageAccessPrice = z.infer<typeof PackageAccessPriceSchema>
export const PackageAccessSchema = z.strictObject({
  mode: z.enum(PackageAccessModes),
  price: PackageAccessPriceSchema.optional(),
  /** Trial window in days (1–365). */
  trialDays: z.number().int().min(1).max(365).optional(),
})
export type PackageAccess = z.infer<typeof PackageAccessSchema>

export const Categories = [
  'productivity',
  'developer-tools',
  'writing',
  'data',
  'media',
  'other',
] as const
export const CategorySchema = z.enum(Categories)
export type Category = (typeof Categories)[number]

const TagSchema = z.string().regex(/^[a-z0-9-]{1,24}$/)

export const StoreEntryVersionSchema = z.strictObject({
  version: PackageVersionStringSchema,
  publishedAt: z.iso.datetime(),
  changelog: z.string().max(4000).nullable(),
  sha256: Sha256Schema,
  size: z.number().int().nonnegative(),
  yanked: z.boolean(),
})
export type StoreEntryVersion = z.infer<typeof StoreEntryVersionSchema>

/** One package as the catalog lists it (specs/store R15). */
export const StoreEntrySchema = z.strictObject({
  id: PackageIdSchema,
  name: z.string().min(1).max(80),
  summary: z.string().min(1).max(200),
  /** Markdown source, rendered by the clients. */
  description: z.string().max(20000),
  category: CategorySchema,
  /** Exactly one emoji, or null. */
  iconEmoji: z.string().max(16).nullable(),
  tags: z.array(TagSchema).max(8),
  homepage: NullableHttpsUrl,
  repository: NullableHttpsUrl,
  /** Paid-access badge of the latest version (specs/store R26); absent = free. */
  access: PackageAccessSchema.optional(),
  publisher: z.strictObject({ name: z.string().min(1).max(32), verified: z.boolean() }),
  downloads: z.number().int().nonnegative(),
  latest: z.strictObject({
    version: PackageVersionStringSchema,
    publishedAt: z.iso.datetime(),
    changelog: z.string().max(4000).nullable(),
    sha256: Sha256Schema,
    size: z.number().int().nonnegative(),
    permissions: z.array(PermissionSchema),
    servers: z.number().int().nonnegative(),
    skills: z.number().int().nonnegative(),
  }),
  /** Newest first, at most 20 (specs/store R8). */
  versions: z.array(StoreEntryVersionSchema).max(20),
})
export type StoreEntry = z.infer<typeof StoreEntrySchema>

export const CatalogDocumentSchema = z.strictObject({
  version: z.literal(1),
  /** Grows by one each time the catalog content changes. */
  seq: z.number().int().positive(),
  generatedAt: z.iso.datetime(),
  packages: z.array(StoreEntrySchema).max(500),
})
export type CatalogDocument = z.infer<typeof CatalogDocumentSchema>

/** `{ payload, signature }`: the signature covers the UTF-8 bytes of `payload`. */
export const SignedCatalogSchema = z.strictObject({
  payload: z.string().max(2_097_152),
  signature: z.strictObject({
    algorithm: z.literal('Ed25519'),
    keyId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    /** base64. */
    value: z.string().min(1),
  }),
})
export type SignedCatalog = z.infer<typeof SignedCatalogSchema>

/** `GET /store/catalog` on the local host: the verified snapshot. */
export const CatalogPageSchema = z.strictObject({
  items: z.array(StoreEntrySchema),
  nextCursor: z.null(),
  fetchedAt: z.iso.datetime(),
  /** True when the last fetch failed and an older snapshot is being served. */
  stale: z.boolean(),
})
export type CatalogPage = z.infer<typeof CatalogPageSchema>

/** One row of the install ledger (specs/packages R13). */
export const InstalledRecordSchema = z.strictObject({
  packageId: PackageIdSchema,
  version: PackageVersionStringSchema,
  name: z.string().min(1).max(80),
  source: z.enum(['store', 'local']),
  installedAt: z.iso.datetime(),
  sha256: Sha256Schema,
  servers: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  skills: z.array(z.string()),
  /** Entitlement evidence of a paid store install (specs/packages R21). */
  entitlement: z
    .strictObject({
      accountId: AccountIdSchema,
      packageId: PackageIdSchema,
      /** `null` = no expiry. */
      expiresAt: z.iso.datetime().nullable(),
    })
    .optional(),
})
export type InstalledRecord = z.infer<typeof InstalledRecordSchema>

export const InstalledListSchema = z.strictObject({
  items: z.array(InstalledRecordSchema),
  nextCursor: z.null(),
})
export type InstalledList = z.infer<typeof InstalledListSchema>

export const UpdateCheckSchema = z.strictObject({
  packageId: PackageIdSchema,
  name: z.string().min(1).max(80),
  installedVersion: PackageVersionStringSchema,
  latestVersion: PackageVersionStringSchema,
})
export type UpdateCheck = z.infer<typeof UpdateCheckSchema>

export const UpdateCheckListSchema = z.strictObject({ items: z.array(UpdateCheckSchema) })
export type UpdateCheckList = z.infer<typeof UpdateCheckListSchema>

/** `202` of the install routes: everything the confirm step shows (specs/store R9). */
export const InstallPreviewSchema = z.strictObject({
  entry: StoreEntrySchema,
  installed: InstalledRecordSchema.nullable(),
  permissions: z.array(PermissionSchema),
  /**
   * Paid-access reservation (specs/store R27): whether the package can be
   * downloaded now — always `true` for free packages, and for paid ones
   * `true` only when the bytes were fetched (a valid entitlement existed).
   */
  entitled: z.boolean(),
})
export type InstallPreview = z.infer<typeof InstallPreviewSchema>

/** `202` of `POST /store/local`: a local package inspected, not yet installed. */
export const LocalInspectionSchema = z.strictObject({
  entry: z.strictObject({
    id: PackageIdSchema,
    name: z.string().min(1).max(80),
    description: z.string().max(200),
    version: PackageVersionStringSchema,
    permissions: z.array(PermissionSchema),
    servers: z.number().int().nonnegative(),
    skills: z.number().int().nonnegative(),
  }),
  sha256: Sha256Schema,
  size: z.number().int().nonnegative(),
  /** The absolute path the user picked. */
  path: z.string().min(1),
})
export type LocalInspection = z.infer<typeof LocalInspectionSchema>

/** A cloud origin with no path, query or fragment; empty = the built-in default. */
const CloudOriginSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    if (value === '') return true
    if (!/^https?:\/\/\S+$/.test(value)) return false
    const url = new URL(value)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === '' &&
      url.username === '' &&
      url.password === ''
    )
  })
  .transform((value) => (value === '' ? '' : value.replace(/\/+$/, '')))

/** A base64url (43 chars) or standard base64 encoding of a 32-byte Ed25519 public key. */
function isPublicKeyText(text: unknown): boolean {
  return typeof text === 'string' && (/^[A-Za-z0-9_-]{43}$/.test(text) || /^[A-Za-z0-9+/]{43}=$/.test(text))
}

/** `{"<keyId>":"<base64 of a 32-byte Ed25519 public key>"}`; empty = the built-in default. */
const StoreKeySchema = z.string().refine((value) => {
  if (value === '') return true
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return false
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false
  const entries = Object.entries(parsed as Record<string, unknown>)
  if (entries.length === 0 || entries.length > 8) return false
  return entries.every(([id, text]) => id !== '' && isPublicKeyText(text))
})

/** The one configuration account and store share (specs/store R1). */
export const StoreConfigSchema = z.strictObject({
  /** Cloud origin; the empty string means the built-in official default. */
  url: CloudOriginSchema,
  storeKey: StoreKeySchema,
  /** Off by default: loopback and private addresses are refused (R2). */
  allowPrivate: z.boolean(),
})
export type StoreConfig = z.infer<typeof StoreConfigSchema>

export const UpdateStoreConfigBodySchema = z
  .strictObject({
    url: CloudOriginSchema.optional(),
    storeKey: StoreKeySchema.optional(),
    allowPrivate: z.boolean().optional(),
  })
  .refine((value) => value.url !== undefined || value.storeKey !== undefined || value.allowPrivate !== undefined)
export type UpdateStoreConfigBody = z.infer<typeof UpdateStoreConfigBodySchema>

export const InstallBodySchema = z.strictObject({
  /** Absent = inspect only (202 preview); true = install (201). */
  confirm: z.boolean().optional(),
  /** Whether MCP servers of the package are created enabled; default true. */
  enableServers: z.boolean().optional(),
})
export type InstallBody = z.infer<typeof InstallBodySchema>

export const LocalInstallBodySchema = z.strictObject({
  /** Absolute path of the `.ipk` file the user picked. */
  path: z
    .string()
    .min(1)
    .refine((value) => value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value)),
  confirm: z.boolean().optional(),
  enableServers: z.boolean().optional(),
})
export type LocalInstallBody = z.infer<typeof LocalInstallBodySchema>

// ---------------------------------------------------------------------------
// Cloud: publisher resources
// ---------------------------------------------------------------------------

export const PackageStatusSchema = z.enum(['draft', 'published', 'suspended'])
export type PackageStatus = z.infer<typeof PackageStatusSchema>

/** Exactly one emoji scalar sequence. */
export const IconEmojiSchema = z
  .string()
  .max(16)
  .refine((value) => /^\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*$/u.test(value))

export const PackageVersionSchema = z.strictObject({
  version: PackageVersionStringSchema,
  changelog: z.string().max(4000).nullable(),
  sha256: Sha256Schema,
  size: z.number().int().nonnegative(),
  permissions: z.array(PermissionSchema),
  /** Copied from the upload's manifest (specs/store R26); absent = free. */
  access: PackageAccessSchema.optional(),
  yanked: z.boolean(),
  createdAt: z.iso.datetime(),
})
export type PackageVersion = z.infer<typeof PackageVersionSchema>

/** A package as its publisher (or an admin) sees it on the cloud. */
export const PublisherPackageSchema = z.strictObject({
  id: PackageIdSchema,
  name: z.string().min(1).max(80),
  summary: z.string().min(1).max(200),
  description: z.string().max(20000),
  category: CategorySchema,
  iconEmoji: z.string().max(16).nullable(),
  tags: z.array(TagSchema).max(8),
  homepage: NullableHttpsUrl,
  repository: NullableHttpsUrl,
  status: PackageStatusSchema,
  downloads: z.number().int().nonnegative(),
  versions: z.array(PackageVersionSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type PublisherPackage = z.infer<typeof PublisherPackageSchema>

export const PublisherPackageListSchema = z.strictObject({
  items: z.array(PublisherPackageSchema),
  nextCursor: z.null(),
})
export type PublisherPackageList = z.infer<typeof PublisherPackageListSchema>

const PackageFields = {
  id: PackageIdSchema,
  name: z.string().trim().min(1).max(80),
  summary: z.string().trim().min(1).max(200),
  description: z.string().max(20000),
  category: CategorySchema,
  iconEmoji: IconEmojiSchema.optional(),
  tags: z.array(TagSchema).max(8).optional(),
  homepage: z.union([z.literal(''), HttpsUrlSchema]).optional(),
  repository: z.union([z.literal(''), HttpsUrlSchema]).optional(),
}

export const CreatePackageBodySchema = z.strictObject(PackageFields)
export type CreatePackageBody = z.infer<typeof CreatePackageBodySchema>

export const UpdatePackageBodySchema = z
  .strictObject({
    name: PackageFields.name.optional(),
    summary: PackageFields.summary.optional(),
    description: PackageFields.description.optional(),
    category: CategorySchema.optional(),
    // An empty icon clears it, like the empty links below (specs/store R19).
    iconEmoji: z.union([z.literal(''), IconEmojiSchema]).optional(),
    tags: z.array(TagSchema).max(8).optional(),
    homepage: z.union([z.literal(''), HttpsUrlSchema]).optional(),
    repository: z.union([z.literal(''), HttpsUrlSchema]).optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined))
export type UpdatePackageBody = z.infer<typeof UpdatePackageBodySchema>

/** The website's catalog page reads plain entries (specs/store R25). */
export const StoreEntryListSchema = z.strictObject({ items: z.array(StoreEntrySchema), nextCursor: z.null() })
export type StoreEntryList = z.infer<typeof StoreEntryListSchema>

// ---------------------------------------------------------------------------
// Website: the runtime site configuration (specs/website)
// ---------------------------------------------------------------------------

export const Platforms = [
  'macos-arm64',
  'macos-x64',
  'windows-x64',
  'windows-arm64',
  'linux-x64',
] as const
export const PlatformSchema = z.enum(Platforms)
export type Platform = (typeof Platforms)[number]

export const SiteReleaseSchema = z.strictObject({
  version: z.string().min(1).max(32),
  publishedAt: z.iso.datetime(),
  assets: z.array(
    z.strictObject({ platform: PlatformSchema, url: HttpsUrlSchema }),
  ),
})
export type SiteRelease = z.infer<typeof SiteReleaseSchema>

export const SiteConfigSchema = z.strictObject({
  name: z.string().min(1).max(32),
  /** The public origin; empty when the host was not given one. */
  origin: CloudOriginSchema,
  docsUrl: NullableHttpsUrl,
  repositoryUrl: NullableHttpsUrl,
  supportEmail: z.string().min(3).max(254).nullable(),
  businessEmail: z.string().min(3).max(254).nullable(),
  /** False when no mail transport is configured: verification and reset are closed. */
  mailConfigured: z.boolean(),
  release: SiteReleaseSchema.nullable(),
})
export type SiteConfig = z.infer<typeof SiteConfigSchema>
