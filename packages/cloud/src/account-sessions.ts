import { type Account, type Clock, type CloudStore, type Device, JsonValueSchema } from '@infinia/v2-protocol'

import { CloudError } from './errors.js'
import {
  AccountRowSchema,
  type AccountRow,
  ACCOUNTS,
  DEVICES,
  DeviceRowSchema,
  readRow,
  toAccount,
} from './rows.js'
import { dropDeviceTokens, portalAccountOf } from './sessions.js'
import { digestOf } from './tokens.js'

/**
 * Portal-session guard and device bookkeeping for the account service (card
 * R10.11): the facade keeps one public surface, these helpers keep the
 * session, device-list and revocation plumbing out of the account rules.
 */

/** What the guard hands the facade: the public account, its row, the cookie digest. */
export interface PortalAccountSession {
  account: Account
  row: AccountRow
  digest: string
}

/** The stored row of an account id, through the by-id index; `null` when gone. */
export async function accountRowOf(store: CloudStore, accountId: string): Promise<AccountRow | null> {
  for (const doc of await store.find(ACCOUNTS, accountId)) {
    const parsed = AccountRowSchema.safeParse(doc.value)
    if (parsed.success) return parsed.data
  }
  return null
}

/**
 * Resolves a live portal session or refuses with `UNAUTHORIZED` (specs/account
 * E22): a missing, expired or dangling session all read the same, and no
 * answer distinguishes them.
 */
export async function requirePortalAccount(
  store: CloudStore,
  clock: Clock,
  sessionToken: string | null,
): Promise<PortalAccountSession> {
  const now = clock.now()
  if (sessionToken === null) throw new CloudError('UNAUTHORIZED', 'a portal session is required')
  const accountId = await portalAccountOf(store, sessionToken, now)
  if (accountId === null) throw new CloudError('UNAUTHORIZED', 'the portal session is missing or expired')
  const row = await accountRowOf(store, accountId)
  if (row === null) throw new CloudError('UNAUTHORIZED', 'the portal session names a missing account')
  return { account: toAccount(row), row, digest: await digestOf(sessionToken) }
}

/** The live device sessions of the account, oldest first, none marked current (R10). */
export async function listAccountDevices(store: CloudStore, accountId: string, now: number): Promise<Device[]> {
  const devices: Device[] = []
  for (const doc of await store.find(DEVICES, accountId)) {
    const parsed = DeviceRowSchema.safeParse(doc.value)
    if (!parsed.success) continue
    const row = parsed.data
    if (row.revokedAt !== null || row.expiresAt <= now) continue
    devices.push({ id: row.id, name: row.name, current: false, createdAt: row.createdAt, lastSeenAt: row.lastSeenAt })
  }
  return devices.sort((left, right) => (left.createdAt < right.createdAt ? -1 : left.createdAt > right.createdAt ? 1 : 0))
}

/**
 * Revokes one device session of the account (R10): `false` when it was
 * already revoked (the repeated call is neither an error nor a new audit
 * line), `DEVICE_NOT_FOUND` when the session is missing or another account's.
 * The session's refresh and access tokens go with it (R11).
 */
export async function revokeAccountDevice(
  store: CloudStore,
  clock: Clock,
  accountId: string,
  deviceId: string,
): Promise<boolean> {
  const row = await readRow(store, DEVICES, deviceId, DeviceRowSchema)
  if (row === null || row.accountId !== accountId) {
    throw new CloudError('DEVICE_NOT_FOUND', 'no such device session of this account')
  }
  if (row.revokedAt !== null) return false
  const now = clock.now()
  await store.put(
    DEVICES,
    deviceId,
    JsonValueSchema.parse({ ...row, revokedAt: now, lastSeenAt: new Date(now).toISOString() }),
    accountId,
  )
  await dropDeviceTokens(store, deviceId)
  return true
}
