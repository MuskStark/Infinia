/*
 * Public surface of @infinia/v2-cloud (card R10). The cloud domain services —
 * accounts and app authorization (specs/account), the store catalog and
 * publishing (specs/store) — are pure: every external effect goes through the
 * ports declared in `@infinia/v2-protocol` (`ports/cloud.ts`). The HTTP host
 * lives in `packages/server/src/cloud`; the adapters (SQLite document store,
 * SMTP, scrypt, Ed25519) in `packages/adapters`; the composition root in
 * `apps/infinia/src/cloud`.
 */

export const CLOUD_PACKAGE_NAME = '@infinia/v2-cloud'

// Foundation (card R10.10): the refusal type, opaque tokens, throttling, the
// audit trail, the stored-row schemas and the serialisation of the services'
// read-modify-write sequences.
export { AuditActions, AuditLog, AuditRowSchema } from './audit.js'
export type { AuditAction, AuditEntry, AuditRow } from './audit.js'
export { CloudError, isCloudError } from './errors.js'
export type { CloudErrorDetails, CloudErrorOptions } from './errors.js'
export { newAccountId, newDeviceId, hexOf } from './ids.js'
export { createMutex } from './mutex.js'
export type { Mutex } from './mutex.js'
export { CLOUD_RATE_POLICIES, RateLimiter, throttleOf } from './rate-limiter.js'
export type { RateLimitPolicies, RateLimitPolicy, RateLimitVerdict } from './rate-limiter.js'
export {
  ACCESS_TOKENS,
  AccountRowSchema,
  ACCOUNTS,
  AuthCodeRowSchema,
  AUDIT,
  AUTH_CODES,
  CatalogStateRowSchema,
  CATALOG_STATE,
  CATALOG_STATE_KEY,
  DEVICES,
  DeviceIdSchema,
  DeviceRowSchema,
  EMAIL_TOKENS,
  EmailTokenRowSchema,
  EntitlementRowSchema,
  ENTITLEMENTS,
  entitlementKey,
  PackageRowSchema,
  PACKAGES,
  PortalSessionRowSchema,
  PORTAL_SESSIONS,
  readRow,
  toAccount,
  REFRESH_TOKENS,
  RefreshTokenRowSchema,
} from './rows.js'
export type {
  AccessTokenRow,
  AccountRow,
  AuthCodeRow,
  CatalogStateRow,
  DeviceRow,
  EmailTokenRow,
  EntitlementRow,
  PackageRow,
  PortalSessionRow,
  RefreshTokenRow,
} from './rows.js'
export {
  ACCESS_TOKEN_TTL_SEC,
  activeDevice,
  closePortalSession,
  dropDeviceTokens,
  insertRefreshToken,
  openPortalSession,
  portalAccountOf,
  refreshTokenOf,
  resolveAccessToken,
  revokeDevices,
  revokePortalSessions,
  REFRESH_TOKEN_TTL_SEC,
  PORTAL_SESSION_TTL_MS,
} from './sessions.js'
export { compareVersions, latestVersion } from './semver.js'
export {
  TOKEN_PREFIXES,
  base64Url,
  digestOf,
  fromBase64,
  isTokenShape,
  mintToken,
  secretsEqual,
  tokenKindOf,
} from './tokens.js'
export type { TokenKind } from './tokens.js'

// Test support: not part of the runtime surface.
export { FakeCloudStore, FakeMailer, FakePasswordHasher, ScriptedBytes } from './testing.js'

// App authorization (card R10.12): the OAuth authorization-code + PKCE flow
// of the desktop client, its rotating refresh tokens and the access tokens
// the rest of the cloud services resolve to an account (specs/account).
export { AUTH_CODE_TTL_MS, REFRESH_GRACE_MS, OAuthService } from './oauth-service.js'
export type { OAuthServiceOptions } from './oauth-service.js'

// Account service (card R10.11): sign-up and sign-in with their throttles,
// the portal-session guard, email verification and password reset with the
// one-time mail tokens, profile and publisher enrolment, and the device list
// (specs/account R1–R6, R12–R13, R19, R21). The mail templates sit beside it.
export { AccountService } from './account-service.js'
export type { AccountServiceOptions } from './account-service.js'
export { RESET_TOKEN_TTL_MS, VERIFY_TOKEN_TTL_MS } from './account-service.js'
export { resetMail, verificationMail } from './mail-templates.js'

// Store catalog and publishing (card R10.13): the catalog document rebuilt
// from storage, its signed envelope (specs/store R8, R15, R16) and the
// publisher / admin service (specs/store R17–R25).
export { buildCatalogDocument, CatalogIssuer } from './catalog.js'
export type { CatalogEnvelope } from './catalog.js'
export { PACKAGE_MAX_BYTES, PublisherStoreService } from './store-service.js'
export type { EntitlementChecker, PublisherStoreServiceOptions } from './store-service.js'

// Paid-download reservation (specs/store R27, 〔2026-12-13 补 · 付费预留〕):
// the entitlement table, the admin grant / revoke and the download guard.
export { EntitlementService } from './entitlements.js'
export type { EntitlementServiceOptions } from './entitlements.js'
