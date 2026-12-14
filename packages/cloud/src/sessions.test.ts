import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { digestOf, mintToken } from './tokens.js'
import {
  activeDevice,
  closePortalSession,
  insertRefreshToken,
  openPortalSession,
  portalAccountOf,
  refreshTokenOf,
  resolveAccessToken,
  revokeDevices,
  revokePortalSessions,
} from './sessions.js'
import { FakeCloudStore, ScriptedBytes } from './testing.js'

const ACCOUNT = 'acc_000000000001'
const DAY = 24 * 60 * 60 * 1000

async function seedDevice(store: FakeCloudStore, id: string, now: number): Promise<string> {
  const at = new Date(now).toISOString()
  store.seed('devices', id, { id, accountId: ACCOUNT, name: 'Infinia', createdAt: at, lastSeenAt: at, expiresAt: now + 30 * DAY, revokedAt: null }, ACCOUNT)
  const refresh = mintToken('refresh', new ScriptedBytes())
  expect(await insertRefreshToken(store, await digestOf(refresh), id, false)).toBe(true)
  return refresh
}

describe('portal sessions', () => {
  it('opens, resolves and closes a 14-day session', async () => {
    const store = new FakeCloudStore()
    const now = 1_000_000
    const token = await openPortalSession(store, new ScriptedBytes(), ACCOUNT, now)
    expect(token).toMatch(/^ps_[A-Za-z0-9_-]{43}$/)
    expect(await portalAccountOf(store, token, now)).toBe(ACCOUNT)
    expect(await portalAccountOf(store, token, now + 14 * DAY - 1)).toBe(ACCOUNT)
    expect(await portalAccountOf(store, token, now + 14 * DAY)).toBeNull()
    await closePortalSession(store, token)
    expect(await portalAccountOf(store, token, now)).toBeNull()
    // The stored key is the digest: the token itself is nowhere in the store.
    expect(JSON.stringify(await store.list('portalSessions'))).not.toContain(token)
  })

  it('treats a missing token as signed out and closing it as a no-op', async () => {
    const store = new FakeCloudStore()
    expect(await portalAccountOf(store, null, 0)).toBeNull()
    expect(await portalAccountOf(store, 'ps_unknown', 0)).toBeNull()
    await closePortalSession(store, null)
    await closePortalSession(store, 'ps_unknown')
  })

  it('revokes the other sessions of the account and keeps the named one', async () => {
    const store = new FakeCloudStore()
    const bytes = new ScriptedBytes()
    const keep = await openPortalSession(store, bytes, ACCOUNT, 0)
    await openPortalSession(store, bytes, ACCOUNT, 0)
    await openPortalSession(store, bytes, 'acc_000000000002', 0)
    await revokePortalSessions(store, ACCOUNT, await digestOf(keep))
    expect((await store.list('portalSessions')).length).toBe(2)
    expect(await portalAccountOf(store, keep, 0)).toBe(ACCOUNT)
  })
})

describe('device sessions', () => {
  it('resolves an access token only while it and its device session live', async () => {
    const store = new FakeCloudStore()
    const now = 5_000_000
    await seedDevice(store, 'ses_000000000001', now)
    const access = mintToken('access', new ScriptedBytes())
    store.seed('accessTokens', await digestOf(access), { accountId: ACCOUNT, deviceId: 'ses_000000000001', expiresAt: now + 1_800_000 }, 'ses_000000000001')
    expect(await resolveAccessToken(store, await digestOf(access), now)).toEqual({ accountId: ACCOUNT, deviceId: 'ses_000000000001' })
    expect(await resolveAccessToken(store, await digestOf(access), now + 1_800_000)).toBeNull()
    expect(await resolveAccessToken(store, await digestOf('at_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), now)).toBeNull()
    store.seed('devices', 'ses_000000000001', { id: 'ses_000000000001', accountId: ACCOUNT, name: 'Infinia', createdAt: 'x', lastSeenAt: 'x', expiresAt: now + 30 * DAY, revokedAt: now }, ACCOUNT)
    expect(await resolveAccessToken(store, await digestOf(access), now)).toBeNull()
  })

  it('revokes every device session of the account but the kept one, and drops their tokens', async () => {
    const store = new FakeCloudStore()
    const now = 5_000_000
    const first = await seedDevice(store, 'ses_000000000001', now)
    await seedDevice(store, 'ses_000000000002', now)
    await seedDevice(store, 'ses_000000000003', now)
    store.seed('accessTokens', 'at-digest', { accountId: ACCOUNT, deviceId: 'ses_000000000002', expiresAt: now + 1000 }, 'ses_000000000002')

    expect(await revokeDevices(store, ACCOUNT, now, new FakeClock(now), 'ses_000000000003')).toBe(2)
    expect(await activeDevice(store, 'ses_000000000001', now)).toBeNull()
    expect(await activeDevice(store, 'ses_000000000003', now)).not.toBeNull()
    expect(await refreshTokenOf(store, await digestOf(first))).toBeNull()
    expect(await store.keysOf('accessTokens')).toEqual([])
    expect((await store.keysOf('refreshTokens')).length).toBe(1)
    // A second pass finds nothing live to count.
    expect(await revokeDevices(store, ACCOUNT, now, new FakeClock(now), 'ses_000000000003')).toBe(0)
  })
})
