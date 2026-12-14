/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { KvProjectStore } from './project-store.js'
import { createSqliteStore, type SqliteStore } from './store.js'

/**
 * Project store adapter tests (specs/projects 依赖与端口, card P1): the KV
 * `projects/` prefix persists records durably, lists them, and answers the
 * R2 directory probe. No new SQL table — everything rides the KV half.
 */

const cleanups: (() => void)[] = []

function makeStore(): SqliteStore {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-projects-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  const store = createSqliteStore(path.join(dir, 'state.db'))
  cleanups.push(() => store.close())
  return store
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function record(id: string, directory: string): {
  id: string
  name: string
  directory: string
  createdAt: string
  updatedAt: string
} {
  return { id, name: id, directory, createdAt: '2026-12-09T08:00:00.000Z', updatedAt: '2026-12-09T08:00:00.000Z' }
}

describe('KvProjectStore', () => {
  it('persists a record and reads it back across a reopen (specs/projects E4 persistence base)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'infinia-projects-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const dbPath = path.join(dir, 'state.db')
    const first = new KvProjectStore(createSqliteStore(dbPath))
    await first.create(record('p_1', '/tmp/proj-a'))
    cleanups.push(() => {
      /* the store below owns the handle */
    })
    const reopened = new KvProjectStore(createSqliteStore(dbPath))
    expect(await reopened.get('p_1')).toEqual(record('p_1', '/tmp/proj-a'))
  })

  it('lists every record and answers get(null) for unknown ids', async () => {
    const store = new KvProjectStore(makeStore())
    await store.create(record('p_1', '/tmp/proj-a'))
    await store.create(record('p_2', '/tmp/proj-b'))
    const all = await store.list()
    expect(all.map((entry) => entry.id)).toEqual(['p_1', 'p_2'])
    expect(await store.get('p_missing')).toBeNull()
  })

  it('finds a record by directory (R2) and none when the directory is free', async () => {
    const store = new KvProjectStore(makeStore())
    await store.create(record('p_1', '/tmp/proj-a'))
    expect((await store.getByDirectory('/tmp/proj-a'))?.id).toBe('p_1')
    expect(await store.getByDirectory('/tmp/other')).toBeNull()
  })

  it('update replaces the stored record and delete removes it', async () => {
    const store = new KvProjectStore(makeStore())
    await store.create(record('p_1', '/tmp/proj-a'))
    await store.update({ ...record('p_1', '/tmp/proj-a'), name: '重命名' })
    expect((await store.get('p_1'))?.name).toBe('重命名')
    await store.delete('p_1')
    expect(await store.get('p_1')).toBeNull()
    expect(await store.list()).toEqual([])
  })
})
