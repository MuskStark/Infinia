import {
  type Account,
  AccountIdSchema,
  type CloudStore,
  EmailSchema,
  PackageIdSchema,
  PublisherPackageSchema,
} from '@infinia/v2-protocol'
import { z } from 'zod'

/**
 * The stored documents of the cloud (card R10.10): one zod schema per
 * collection row, the collection names and the key conventions. Keys are what
 * makes a value unique — an account keyed by its email, a version keyed by
 * `<id>@<version>` — so `CloudStore.insert` returning `false` is the only
 * uniqueness mechanism the services need. Secrets (tokens, codes) never
 * appear in a key or a value: their SHA-256 does.
 */

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/)
const HttpsOrNull = z.string().regex(/^https:\/\/\S+$/).max(2048).nullable()
const EpochMs = z.number().int().nonnegative()

// --- accounts ---------------------------------------------------------------

export const ACCOUNTS = 'accounts'

/** The account as stored; the public `Account` is derived and drops the secrets. */
export const AccountRowSchema = z.strictObject({
  id: AccountIdSchema,
  email: EmailSchema,
  /** `scrypt$N$r$p$<salt>$<hash>` (specs/account R1). */
  passwordHash: z.string().min(1),
  displayName: z.string().min(1).max(32),
  avatarUrl: HttpsOrNull,
  emailVerified: z.boolean(),
  isAdmin: z.boolean(),
  isPublisher: z.boolean(),
  createdAt: z.iso.datetime(),
})
export type AccountRow = z.output<typeof AccountRowSchema>
/** key: email (already normalised); index: account id. */

/**
 * The public `Account` of a stored row: the same fields minus the password
 * hash and the admin role (R19 of specs/account — the role stays internal;
 * `isPublisher` is public because the website shows it).
 */
export function toAccount(row: AccountRow): Account {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    emailVerified: row.emailVerified,
    isPublisher: row.isPublisher,
    createdAt: row.createdAt,
  }
}

// --- email tokens -----------------------------------------------------------

export const EMAIL_TOKENS = 'emailTokens'

export const EmailTokenRowSchema = z.strictObject({
  kind: z.enum(['verify', 'reset']),
  accountId: AccountIdSchema,
  expiresAt: EpochMs,
  /** Set when consumed, so a second presentation is refused as invalid. */
  usedAt: EpochMs.nullable(),
  createdAt: z.iso.datetime(),
})
export type EmailTokenRow = z.output<typeof EmailTokenRowSchema>
/** key: digest of the token; index: `<kind>:<accountId>`. */

// --- portal sessions --------------------------------------------------------

export const PORTAL_SESSIONS = 'portalSessions'

/** A website session (the `infinia_portal` cookie); 14 days (R5). */
export const PortalSessionRowSchema = z.strictObject({
  accountId: AccountIdSchema,
  createdAt: z.iso.datetime(),
  expiresAt: EpochMs,
})
export type PortalSessionRow = z.output<typeof PortalSessionRowSchema>
/** key: digest of the cookie token; index: account id. */

// --- device sessions --------------------------------------------------------

export const DEVICES = 'devices'

export const DeviceIdSchema = z.string().regex(/^ses_[0-9a-f]{12}$/)

/**
 * One app installation's session (specs/account R10): it owns the refresh
 * token chain ({@link REFRESH_TOKENS}) and, through `id`, every access token
 * issued from it. Revoking the session (R11, a replayed refresh) ends them
 * all at once — the access-token rows are checked against this row, never
 * rewritten.
 */
export const DeviceRowSchema = z.strictObject({
  id: DeviceIdSchema,
  accountId: AccountIdSchema,
  /** `deviceName` of the exchange that opened the session (≤ 80, default `Infinia`). */
  name: z.string().min(1).max(80),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  /** Expiry of the current refresh token; moves forward on every rotation. */
  expiresAt: EpochMs,
  revokedAt: EpochMs.nullable(),
})
export type DeviceRow = z.output<typeof DeviceRowSchema>
/** key: id; index: account id. */

export const REFRESH_TOKENS = 'refreshTokens'

/**
 * A refresh token of a device session. After a rotation the replaced token
 * stays here as `previous`: presenting it again is the replay the rotation
 * scheme detects (specs/account「刷新令牌轮换」).
 */
export const RefreshTokenRowSchema = z.strictObject({
  deviceId: DeviceIdSchema,
  previous: z.boolean(),
  /** When the token was superseded (became `previous`); null while it is current. */
  rotatedAt: EpochMs.nullable(),
})
export type RefreshTokenRow = z.output<typeof RefreshTokenRowSchema>
/** key: digest of the token; index: device id. */

export const ACCESS_TOKENS = 'accessTokens'

export const AccessTokenRowSchema = z.strictObject({
  accountId: AccountIdSchema,
  deviceId: DeviceIdSchema,
  expiresAt: EpochMs,
})
export type AccessTokenRow = z.output<typeof AccessTokenRowSchema>
/** key: digest of the token; index: device id. */

export const AUTH_CODES = 'authCodes'

export const AuthCodeRowSchema = z.strictObject({
  accountId: AccountIdSchema,
  redirectUri: z.string().min(1),
  codeChallenge: z.string().min(1),
  state: z.string().min(1),
  expiresAt: EpochMs,
})
export type AuthCodeRow = z.output<typeof AuthCodeRowSchema>
/** key: digest of the code. Consumption is the `delete` of the row (R8). */

// --- store ------------------------------------------------------------------

export const PACKAGES = 'packages'

/** A package as its publisher sees it, plus the owner the public shape omits. */
export const PackageRowSchema = PublisherPackageSchema.extend({
  ownerAccountId: AccountIdSchema,
  /** Downloads per version (R18); the package total is `downloads`. */
  versionDownloads: z.record(z.string(), z.number().int().nonnegative()),
})
export type PackageRow = z.output<typeof PackageRowSchema>
/** key: package id; index: owner account id. */

export const CATALOG_STATE = 'catalogState'

export const CATALOG_STATE_KEY = 'catalog'

export const CatalogStateRowSchema = z.strictObject({
  seq: z.number().int().positive(),
  /** The last signed `payload`; `seq` grows only when it changes (R16). */
  lastPayload: z.string().nullable(),
  /** When the content last changed — the document's `generatedAt`. */
  generatedAt: z.iso.datetime().nullable(),
})
export type CatalogStateRow = z.output<typeof CatalogStateRowSchema>

export const AUDIT = 'audit'

// --- store entitlements (specs/store R27, paid reservation) ------------------

export const ENTITLEMENTS = 'entitlements'

/**
 * One paid-download entitlement (specs/store R27 〔2026-12-13 补 · 付费预留〕):
 * `<account, packageId, expiresAt|null, source>`. There is no purchase flow
 * yet — rows are written only by the admin `grant` command (`source:'grant'`);
 * `purchase` / `trial` are reserved. `expiresAt: null` = no expiry; a past
 * timestamp simply never validates.
 */
export const EntitlementRowSchema = z.strictObject({
  accountId: AccountIdSchema,
  packageId: PackageIdSchema,
  expiresAt: z.iso.datetime().nullable(),
  source: z.enum(['purchase', 'grant', 'trial']),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type EntitlementRow = z.output<typeof EntitlementRowSchema>
/** key: `<accountId>@<packageId>`; index: account id. */

/** The storage key of one account's entitlement for one package. */
export function entitlementKey(accountId: string, packageId: string): string {
  return `${accountId}@${packageId}`
}

// --- helpers ----------------------------------------------------------------

/**
 * Reads one row of a collection and checks its shape; `null` for a missing
 * or unreadable document. A row that fails its schema is a damaged store, so
 * callers treat it exactly like a missing one (sign-in as "no such account").
 */
export async function readRow<S extends z.ZodType>(
  store: CloudStore,
  collection: string,
  key: string,
  schema: S,
): Promise<z.output<S> | null> {
  const value = await store.get(collection, key)
  if (value === null) return null
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : null
}
