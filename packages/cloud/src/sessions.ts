import { type ByteSource, type Clock, type CloudStore, JsonValueSchema } from '@infinia/v2-protocol'

import { digestOf, mintToken } from './tokens.js'
import {
  ACCESS_TOKENS,
  AccessTokenRowSchema,
  DEVICES,
  DeviceRowSchema,
  type DeviceRow,
  PORTAL_SESSIONS,
  PortalSessionRowSchema,
  readRow,
  REFRESH_TOKENS,
  RefreshTokenRowSchema,
} from './rows.js'

/**
 * Session bookkeeping shared by the account and the authorization services
 * (specs/account R5, R9–R11): token lifetimes, the portal session, and the
 * rule that revoking a device session ends its refresh and access tokens.
 */

export const ACCESS_TOKEN_TTL_SEC = 1800
export const REFRESH_TOKEN_TTL_SEC = 2_592_000
export const PORTAL_SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000

/** The device session when it still admits its tokens: not revoked, not expired. */
export async function activeDevice(store: CloudStore, deviceId: string, now: number): Promise<DeviceRow | null> {
  const row = await readRow(store, DEVICES, deviceId, DeviceRowSchema)
  if (row === null || row.revokedAt !== null || row.expiresAt <= now) return null
  return row
}

/** Opens a portal session (the cookie of the website) and returns its token. */
export async function openPortalSession(
  store: CloudStore,
  bytes: ByteSource,
  accountId: string,
  now: number,
): Promise<string> {
  const token = mintToken('portal', bytes)
  const row = { accountId, createdAt: new Date(now).toISOString(), expiresAt: now + PORTAL_SESSION_TTL_MS }
  await store.put(PORTAL_SESSIONS, await digestOf(token), JsonValueSchema.parse(row), accountId)
  return token
}

/** Closes a portal session; an unknown or expired token is not an error. */
export async function closePortalSession(store: CloudStore, sessionToken: string | null): Promise<void> {
  if (sessionToken !== null) await store.delete(PORTAL_SESSIONS, await digestOf(sessionToken))
}

/** The account a live portal session belongs to, or `null`. */
export async function portalAccountOf(store: CloudStore, sessionToken: string | null, now: number): Promise<string | null> {
  if (sessionToken === null) return null
  const row = await readRow(store, PORTAL_SESSIONS, await digestOf(sessionToken), PortalSessionRowSchema)
  if (row === null || row.expiresAt <= now) return null
  return row.accountId
}

/** Closes every portal session of the account but the one at `keepDigest`. */
export async function revokePortalSessions(store: CloudStore, accountId: string, keepDigest?: string): Promise<void> {
  for (const doc of await store.find(PORTAL_SESSIONS, accountId)) {
    if (doc.key !== keepDigest) await store.delete(PORTAL_SESSIONS, doc.key)
  }
}

/**
 * Ends the access token at `digest` (R9: expired, unknown or revoked are all
 * the same answer); resolves its row and the live device session it rode on.
 */
export async function resolveAccessToken(
  store: CloudStore,
  digest: string,
  now: number,
): Promise<{ accountId: string; deviceId: string } | null> {
  const access = await readRow(store, ACCESS_TOKENS, digest, AccessTokenRowSchema)
  if (access === null || access.expiresAt <= now) return null
  const device = await activeDevice(store, access.deviceId, now)
  return device === null ? null : { accountId: access.accountId, deviceId: device.id }
}

/** Registers a refresh token of a device session; `false` when the digest is taken. */
export async function insertRefreshToken(
  store: CloudStore,
  digest: string,
  deviceId: string,
  previous: boolean,
): Promise<boolean> {
  return store.insert(REFRESH_TOKENS, digest, { deviceId, previous, rotatedAt: null }, deviceId)
}

/** The row of a refresh token (current or previous), or `null`. */
export async function refreshTokenOf(
  store: CloudStore,
  digest: string,
): Promise<{ deviceId: string; previous: boolean; rotatedAt: number | null } | null> {
  const row = await readRow(store, REFRESH_TOKENS, digest, RefreshTokenRowSchema)
  return row === null ? null : { deviceId: row.deviceId, previous: row.previous, rotatedAt: row.rotatedAt }
}

/** Drops every refresh and access token of the device session. */
export async function dropDeviceTokens(store: CloudStore, deviceId: string): Promise<void> {
  for (const doc of await store.find(REFRESH_TOKENS, deviceId)) await store.delete(REFRESH_TOKENS, doc.key)
  for (const doc of await store.find(ACCESS_TOKENS, deviceId)) await store.delete(ACCESS_TOKENS, doc.key)
}

/**
 * Revokes every device session of the account — the effect of a password
 * change, a reset (R11) and a replayed refresh — but the one at `keepDeviceId`
 * (a password change keeps the session the request came from). Returns how
 * many were still live.
 */
export async function revokeDevices(
  store: CloudStore,
  accountId: string,
  now: number,
  clock: Clock,
  keepDeviceId?: string,
): Promise<number> {
  let live = 0
  for (const doc of await store.find(DEVICES, accountId)) {
    const row = DeviceRowSchema.safeParse(doc.value)
    if (!row.success) continue
    const device = row.data
    if (keepDeviceId !== undefined && device.id === keepDeviceId) continue
    if (device.revokedAt === null) {
      live += 1
      const lastSeenAt = new Date(clock.now()).toISOString()
      await store.put(DEVICES, device.id, JsonValueSchema.parse({ ...device, revokedAt: now, lastSeenAt }), accountId)
    }
    await dropDeviceTokens(store, device.id)
  }
  return live
}
