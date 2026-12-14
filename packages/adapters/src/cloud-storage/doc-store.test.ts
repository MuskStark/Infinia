/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createSqliteDocStore, type SqliteDocStore } from './doc-store.js'

/**
 * SQLite document store tests (card R10.7): insert uniqueness (S-12 R16,
 * S-24), `put` overwrite with index replacement, `find` hits and ordering,
 * `delete` return values, persistence across close/reopen and `:memory:`
 * mode. Every file test runs in a temp directory removed afterwards.
 */

const cleanups: (() => void)[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-cloud-docs-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeStore(): SqliteDocStore {
  // The parent directory does not exist yet and must be created by the factory.
  const store = createSqliteDocStore(path.join(tempDir(), 'nested', 'docs.db'))
  cleanups.push(() => store.close())
  return store
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

describe('sqlite doc store', () => {
  it('① insert resolves false on a duplicate key and keeps the original value', async () => {
    const store = makeStore()
    expect(await store.insert('accounts', 'a@x.dev', { plan: 'free' }, 'a@x.dev')).toBe(true)
    expect(await store.insert('accounts', 'a@x.dev', { plan: 'pro' }, 'other@x.dev')).toBe(false)
    expect(await store.get('accounts', 'a@x.dev')).toEqual({ plan: 'free' })
    // Keys are unique per collection, not globally.
    expect(await store.insert('packages', 'a@x.dev', { v: 1 })).toBe(true)
  })

  it('② put inserts a new key and overwrites an existing one with a new index', async () => {
    const store = makeStore()
    await store.put('accounts', 'a@x.dev', { plan: 'free' }, 'a@x.dev')
    expect(await store.get('accounts', 'a@x.dev')).toEqual({ plan: 'free' })

    await store.put('accounts', 'a@x.dev', { plan: 'pro' }, 'renamed@x.dev')
    expect(await store.get('accounts', 'a@x.dev')).toEqual({ plan: 'pro' })
    expect(await store.find('accounts', 'renamed@x.dev')).toEqual([
      { key: 'a@x.dev', value: { plan: 'pro' } },
    ])
    expect(await store.find('accounts', 'a@x.dev')).toEqual([])
  })

  it('③ find returns hits sorted by key and stops matching once the index is undefined', async () => {
    const store = makeStore()
    await store.put('pkgs', 'b@2', { v: 2 }, 'same-owner')
    await store.put('pkgs', 'a@1', { v: 1 }, 'same-owner')
    await store.put('pkgs', 'c@3', { v: 3 }, 'same-owner')
    await store.put('pkgs', 'd@4', { v: 4 }, 'other-owner')

    expect(await store.find('pkgs', 'same-owner')).toEqual([
      { key: 'a@1', value: { v: 1 } },
      { key: 'b@2', value: { v: 2 } },
      { key: 'c@3', value: { v: 3 } },
    ])

    // `put` without an index clears it, so the document drops out of `find`.
    await store.put('pkgs', 'b@2', { v: 2 })
    expect((await store.find('pkgs', 'same-owner')).map((doc) => doc.key)).toEqual(['a@1', 'c@3'])
    expect(await store.find('pkgs', 'missing-index')).toEqual([])
  })

  it('④ delete resolves true when a row went and false when it did not', async () => {
    const store = makeStore()
    await store.put('accounts', 'a@x.dev', { plan: 'free' })
    expect(await store.delete('accounts', 'a@x.dev')).toBe(true)
    expect(await store.delete('accounts', 'a@x.dev')).toBe(false)
    expect(await store.get('accounts', 'a@x.dev')).toBeNull()
    expect(await store.get('accounts', 'ghost')).toBeNull()
  })

  it('⑤ data survives close and reopen on a real file', async () => {
    const dbPath = path.join(tempDir(), 'nested', 'docs.db')
    const first = createSqliteDocStore(dbPath)
    await first.put('accounts', 'a@x.dev', { plan: 'free' }, 'a@x.dev')
    await first.insert('accounts', 'b@x.dev', { plan: 'pro' })
    first.close()

    const second = createSqliteDocStore(dbPath)
    cleanups.push(() => second.close())
    expect(await second.get('accounts', 'a@x.dev')).toEqual({ plan: 'free' })
    expect((await second.list('accounts')).map((doc) => doc.key)).toEqual(['a@x.dev', 'b@x.dev'])
  })

  it('⑥ list returns only the collection, sorted by key', async () => {
    const store = makeStore()
    await store.put('accounts', 'z@x.dev', { n: 1 })
    await store.put('accounts', 'a@x.dev', { n: 2 })
    await store.put('packages', 'm@1', { n: 3 })

    expect(await store.list('accounts')).toEqual([
      { key: 'a@x.dev', value: { n: 2 } },
      { key: 'z@x.dev', value: { n: 1 } },
    ])
    expect(await store.list('packages')).toEqual([{ key: 'm@1', value: { n: 3 } }])
    expect(await store.list('missing')).toEqual([])
  })

  it("⑦ ':memory:' opens without touching the file system", async () => {
    const store = createSqliteDocStore(':memory:')
    cleanups.push(() => store.close())
    await store.put('accounts', 'a@x.dev', { plan: 'free' }, 'a@x.dev')
    expect(await store.get('accounts', 'a@x.dev')).toEqual({ plan: 'free' })
    expect(await store.find('accounts', 'a@x.dev')).toEqual([
      { key: 'a@x.dev', value: { plan: 'free' } },
    ])
  })
})
