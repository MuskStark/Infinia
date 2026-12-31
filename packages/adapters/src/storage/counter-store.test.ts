/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createSqliteStore } from './store.js'

/**
 * The SQLite store's atomic counter (specs/workflow R30-R31〔2026-12-29 补 ·
 * 安全审查〕): distinct values for concurrent callers, restart durability,
 * seed adoption for absent counters and the kv-key contract.
 */

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function openStore(file: string): ReturnType<typeof createSqliteStore> {
  const store = createSqliteStore(file)
  cleanups.push(() => store.close())
  return store
}

describe('SqliteStore.nextCounter', () => {
  it('hands distinct values to concurrent callers of one name and keeps names independent', async () => {
    const store = openStore(path.join(mkdtempSync(path.join(tmpdir(), 'infinia-counter-')), 'state.db'))
    const values = await Promise.all(Array.from({ length: 12 }, () => store.nextCounter('counters/x')))
    expect([...values].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    await store.nextCounter('counters/b')
    // The state is the kv number at the counter name (the port contract).
    await expect(store.get('counters/x')).resolves.toBe(12)
    await expect(store.get('counters/b')).resolves.toBe(1)
  })

  it('survives a close and reopen', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'infinia-counter-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = path.join(dir, 'state.db')
    await openStore(file).nextCounter('counters/durable')
    await expect(openStore(file).nextCounter('counters/durable')).resolves.toBe(2)
  })

  it('adopts a legacy sequence key and the seed only while the counter is absent', async () => {
    const store = openStore(path.join(mkdtempSync(path.join(tmpdir(), 'infinia-counter-')), 'state.db'))
    // A legacy seq number written by older code is adopted verbatim.
    await store.set('runs/audit-seq', 41)
    await expect(store.nextCounter('runs/audit-seq')).resolves.toBe(42)
    let seedCalls = 0
    const seed = async (): Promise<number> => {
      seedCalls += 1
      return 7
    }
    await expect(store.nextCounter('runs/by-workflow/w_1', seed)).resolves.toBe(8)
    await expect(store.nextCounter('runs/by-workflow/w_1', seed)).resolves.toBe(9)
    expect(seedCalls).toBe(1)
  })
})
