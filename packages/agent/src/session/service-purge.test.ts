import { describe, expect, it } from 'vitest'

import { createRig } from './orchestrator-rig.js'

/**
 * Archive purge (specs/web R94 修订 · 数据设置接线卡): 清空归档 removes every
 * archived session; the auto-clean (specs/settings R41) removes archived
 * sessions last updated before the cutoff. Live sessions are untouched.
 */

describe('SessionService purgeArchived / purgeArchivedBefore', () => {
  it('清空归档: purgeArchived removes only archived sessions and reports the count', async () => {
    const rig = await createRig()
    const live = await rig.service.createSession()
    const old = await rig.service.createSession()
    const other = await rig.service.createSession()
    await rig.service.update(old.id, { archived: true })
    await rig.service.update(other.id, { archived: true })

    expect(await rig.service.purgeArchived()).toBe(2)
    const remaining = rig.service.list().map((state) => state.id)
    expect(remaining).toEqual([live.id])
    // The purged ids are gone for good (S-04 R21 semantics).
    await expect(rig.service.attach(old.id)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
    await expect(rig.service.attach(other.id)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('specs/settings R41: purgeArchivedBefore removes only expired archived sessions', async () => {
    const rig = await createRig()
    const expired = await rig.service.createSession()
    await rig.service.update(expired.id, { archived: true })
    // Advance fake time so the two archived sessions' update stamps differ.
    rig.clock.advance(60_000)
    const fresh = await rig.service.createSession()
    await rig.service.update(fresh.id, { archived: true })
    rig.clock.advance(60_000)
    const liveOld = await rig.service.createSession()
    // The live session gets an old update too — retention never touches it.
    await rig.service.update(liveOld.id, { title: 'still-live' })

    // The cutoff sits between the two archived sessions' update times.
    const states = rig.service.list()
    const freshUpdated = states.find((state) => state.id === fresh.id)?.updatedAt ?? ''
    const cutoff = new Date(Date.parse(freshUpdated) - 1).toISOString()

    expect(await rig.service.purgeArchivedBefore(cutoff)).toBe(1)
    const remaining = rig.service.list().map((state) => state.id)
    // Sorted on both sides: ids embed a real-time stamp, so two sessions
    // created in one millisecond can list in either order.
    expect([...remaining].sort()).toEqual([fresh.id, liveOld.id].sort())
    await expect(rig.service.attach(expired.id)).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })

  it('a session updated before the cutoff but never archived survives', async () => {
    const rig = await createRig()
    const live = await rig.service.createSession()
    await rig.service.update(live.id, { title: 'x' })
    expect(await rig.service.purgeArchivedBefore('2999-01-01T00:00:00.000Z')).toBe(0)
    expect(rig.service.list()).toHaveLength(1)
  })
})
