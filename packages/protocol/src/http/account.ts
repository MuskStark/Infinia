import { z } from 'zod'

import { AccountIdSchema, PackageIdSchema } from './store.js'

/**
 * Account resources (specs/account S-24). Three surfaces share this file:
 * the cloud API (`Account`, `Device`, `TokenSet` and the auth / OAuth request
 * bodies), the portal session of the website, and the one resource the local
 * host exposes to the app — `AccountState`. Tokens themselves never appear in
 * an `AccountState`: the renderer only ever sees `authorizeUrl`.
 */

/** Account id: `acc_` + 12 lowercase hex digits (the schema itself lives in store.ts
 * and reaches the package surface through that file's export). */

/** Lower-cased, trimmed email; the local part ≤ 64, the domain ≥ 2 TLD chars. */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/)
  .max(254)

/** 8–128 characters, never trimmed (S-24 R1). */
export const PasswordSchema = z.string().min(8).max(128)

export const AccountSchema = z.strictObject({
  id: AccountIdSchema,
  email: z.string().min(3).max(254),
  displayName: z.string().min(1).max(32),
  /** `https://` URL or null; an empty input is stored as null. */
  avatarUrl: z.string().regex(/^https:\/\/\S+$/).nullable(),
  emailVerified: z.boolean(),
  isPublisher: z.boolean(),
  createdAt: z.iso.datetime(),
})
export type Account = z.infer<typeof AccountSchema>

/** One device session (an app that signed in through `/authorize`). */
export const DeviceSchema = z.strictObject({
  id: z.string().regex(/^ses_[0-9a-f]{12}$/),
  name: z.string().min(1).max(80),
  /** True for the device session the calling access token belongs to. */
  current: z.boolean(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
})
export type Device = z.infer<typeof DeviceSchema>

export const DeviceListSchema = z.strictObject({ items: z.array(DeviceSchema), nextCursor: z.null() })
export type DeviceList = z.infer<typeof DeviceListSchema>

/**
 * One store entitlement of the signed-in account (specs/store R27, paid
 * reservation): the package the account may download, until when (`null` =
 * no expiry) and how it was obtained. There is no purchase flow yet —
 * `purchase` is reserved; today only an admin `grant` writes rows.
 */
export const EntitlementSourceSchema = z.enum(['purchase', 'grant', 'trial'])
export type EntitlementSource = z.infer<typeof EntitlementSourceSchema>
export const EntitlementSchema = z.strictObject({
  packageId: PackageIdSchema,
  expiresAt: z.iso.datetime().nullable(),
  source: EntitlementSourceSchema,
})
export type Entitlement = z.infer<typeof EntitlementSchema>
export const EntitlementListSchema = z.strictObject({ items: z.array(EntitlementSchema), nextCursor: z.null() })
export type EntitlementList = z.infer<typeof EntitlementListSchema>

/** Answer of the token endpoint: opaque tokens plus the account they open. */
export const TokenSetSchema = z.strictObject({
  accessToken: z.string().regex(/^at_[A-Za-z0-9_-]{43}$/),
  refreshToken: z.string().regex(/^rt_[A-Za-z0-9_-]{43}$/),
  expiresIn: z.number().int().positive(),
  refreshExpiresIn: z.number().int().positive(),
  account: AccountSchema,
})
export type TokenSet = z.infer<typeof TokenSetSchema>

/** `GET /auth/session`: the portal session's account, or null when signed out. */
export const PortalSessionSchema = z.strictObject({ account: AccountSchema.nullable() })
export type PortalSession = z.infer<typeof PortalSessionSchema>

// ---------------------------------------------------------------------------
// Cloud request bodies
// ---------------------------------------------------------------------------

export const DisplayNameSchema = z.string().trim().min(1).max(32)

export const SignUpBodySchema = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: DisplayNameSchema.optional(),
})
export type SignUpBody = z.infer<typeof SignUpBodySchema>

export const SignInBodySchema = z.strictObject({ email: EmailSchema, password: PasswordSchema })
export type SignInBody = z.infer<typeof SignInBodySchema>

export const EmailTokenSchema = z.string().regex(/^evt_[A-Za-z0-9_-]{43}$/)

export const VerificationConfirmBodySchema = z.strictObject({ token: EmailTokenSchema })
export type VerificationConfirmBody = z.infer<typeof VerificationConfirmBodySchema>

export const ResetRequestBodySchema = z.strictObject({ email: EmailSchema })
export type ResetRequestBody = z.infer<typeof ResetRequestBodySchema>

export const ResetConfirmBodySchema = z.strictObject({ token: EmailTokenSchema, password: PasswordSchema })
export type ResetConfirmBody = z.infer<typeof ResetConfirmBodySchema>

export const PasswordBodySchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: PasswordSchema,
})
export type PasswordBody = z.infer<typeof PasswordBodySchema>

export const UpdateAccountBodySchema = z.strictObject({
  displayName: DisplayNameSchema.optional(),
  avatarUrl: z.union([z.literal(''), z.string().regex(/^https:\/\/\S+$/)]).optional(),
})
export type UpdateAccountBody = z.infer<typeof UpdateAccountBodySchema>

/** `http://127.0.0.1:<port>/account/callback` — any port (RFC 8252 §7.3). */
export const LoopbackRedirectSchema = z
  .string()
  .regex(/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/account\/callback$/)
  .refine((value) => {
    const port = Number(/:(\d+)\//.exec(value)?.[1])
    return port >= 1 && port <= 65535
  })
export type LoopbackRedirect = z.infer<typeof LoopbackRedirectSchema>

/** base64url of 32–96 random bytes, unpadded. */
export const CodeVerifierSchema = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/)
export const CodeChallengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/)
export const StateSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

export const OAuthAuthorizeBodySchema = z.strictObject({
  redirectUri: LoopbackRedirectSchema,
  codeChallenge: CodeChallengeSchema,
  state: StateSchema,
})
export type OAuthAuthorizeBody = z.infer<typeof OAuthAuthorizeBodySchema>

export const OAuthDenyBodySchema = z.strictObject({
  redirectUri: LoopbackRedirectSchema,
  state: StateSchema,
})
export type OAuthDenyBody = z.infer<typeof OAuthDenyBodySchema>

export const OAuthTokenRequestSchema = z.discriminatedUnion('grantType', [
  z.strictObject({
    grantType: z.literal('authorization_code'),
    code: z.string().regex(/^ac_[A-Za-z0-9_-]{43}$/),
    codeVerifier: CodeVerifierSchema,
    redirectUri: LoopbackRedirectSchema,
    deviceName: z.string().trim().min(1).max(80).optional(),
  }),
  z.strictObject({
    grantType: z.literal('refresh_token'),
    refreshToken: z.string().regex(/^rt_[A-Za-z0-9_-]{43}$/),
  }),
])
export type OAuthTokenRequest = z.infer<typeof OAuthTokenRequestSchema>

export const OAuthRevokeBodySchema = z.strictObject({
  refreshToken: z.string().regex(/^rt_[A-Za-z0-9_-]{43}$/),
})
export type OAuthRevokeBody = z.infer<typeof OAuthRevokeBodySchema>

export const OAuthRedirectSchema = z.strictObject({ redirectTo: z.string().min(1).max(2048) })
export type OAuthRedirect = z.infer<typeof OAuthRedirectSchema>

// ---------------------------------------------------------------------------
// The local host's resource
// ---------------------------------------------------------------------------

export const AuthorizingSchema = z.strictObject({
  /** The `/authorize` URL the renderer opens in the system browser. */
  authorizeUrl: z.string().min(1).max(4096),
  startedAt: z.iso.datetime(),
})
export type Authorizing = z.infer<typeof AuthorizingSchema>

/**
 * The app's whole view of the account (S-24「本地账号状态」). The shape
 * follows the state machine: `signed-out` carries neither account nor
 * authorization, `authorizing` carries the authorization only, `signed-in`
 * carries the account only.
 */
export const AccountStateSchema = z
  .strictObject({
    state: z.enum(['signed-out', 'authorizing', 'signed-in']),
    account: AccountSchema.nullable(),
    authorizing: AuthorizingSchema.nullable(),
    /** Error code of the last failed sign-in attempt; null when none. */
    lastErrorCode: z.string().min(1).max(64).nullable(),
    /** Signed in but the cloud service is unreachable (S-24 R16). */
    offline: z.boolean().optional(),
  })
  .refine((value) => {
    if (value.state === 'signed-out') return value.account === null && value.authorizing === null
    if (value.state === 'authorizing') return value.account === null && value.authorizing !== null
    return value.account !== null && value.authorizing === null
  })
export type AccountState = z.infer<typeof AccountStateSchema>
