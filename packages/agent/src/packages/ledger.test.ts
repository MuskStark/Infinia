import { describe, expect, it } from 'vitest'

import { FakeStorePort, type InstalledRecord } from '@infinia/v2-protocol'

import { LEDGER_KEY, readLedger, writeLedger } from './ledger.js'

/**
 * specs/packages R13 (card R10.2): the ledger lives under one store key,
 * missing or unreadable reads as empty, and the packages stay sorted by
 * packageId in both directions.
 */

function record(packageId: string): InstalledRecord {
  return {
    packageId,
    version: '1.0.0',
    name: 'Some Package',
    source: 'store',
    installedAt: '2026-12-12T00:00:00.000Z',
    sha256: 'a'.repeat(64),
    servers: [],
    skills: [],
  }
}

/** The same shape as plain JSON (no optional fields in play), for the raw
 * store writes: the ledger's storage layer must stay JSON through the
 * optional entitlement evidence, R21. */
function rawRecord(packageId: string) {
  return {
    packageId,
    version: '1.0.0',
    name: 'Some Package',
    source: 'store' as const,
    installedAt: '2026-12-12T00:00:00.000Z',
    sha256: 'a'.repeat(64),
    servers: [] as Array<{ id: string; name: string }>,
    skills: [] as string[],
  }
}

describe('readLedger', () => {
  it('reads the empty default when the key is missing', async () => {
    const store = new FakeStorePort()
    expect(await readLedger(store)).toEqual({ version: 1, packages: [] })
  })

  it('round-trips what writeLedger stored under store/ledger', async () => {
    const store = new FakeStorePort()
    const ledger = { version: 1 as const, packages: [record('app.infinia.doc-tools')] }
    await writeLedger(store, ledger)
    expect(await store.get(LEDGER_KEY)).toEqual(ledger)
    expect(await readLedger(store)).toEqual(ledger)
  })

  it('sorts by packageId on read and on write', async () => {
    const store = new FakeStorePort()
    await writeLedger(store, {
      version: 1,
      packages: [record('app.infinia.zeta'), record('app.infinia.alpha'), record('app.infinia.midway')],
    })
    expect((await readLedger(store)).packages.map((entry) => entry.packageId)).toEqual([
      'app.infinia.alpha',
      'app.infinia.midway',
      'app.infinia.zeta',
    ])
    // An externally written unsorted ledger still reads sorted.
    await store.set(LEDGER_KEY, {
      version: 1,
      packages: [rawRecord('app.infinia.zeta'), rawRecord('app.infinia.alpha')],
    })
    expect((await readLedger(store)).packages.map((entry) => entry.packageId)).toEqual([
      'app.infinia.alpha',
      'app.infinia.zeta',
    ])
  })

  it('falls back to the empty default on an unreadable stored value', async () => {
    const store = new FakeStorePort()
    await store.set(LEDGER_KEY, { version: 2, packages: 'garbage' })
    expect(await readLedger(store)).toEqual({ version: 1, packages: [] })
  })
})
