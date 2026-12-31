/// <reference types="node" />

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'

import type { SessionEventInput } from '@infinia/v2-protocol'

import { migrate, migrateDownAll } from './migrator.js'
import { createSqliteStore, type SqliteStore } from './store.js'

/**
 * Store adapter tests (card R2.3, specs/session SPEC.md): migration up/down,
 * kv state, monotonic `seq` (R3/R4/E7/E12), copy/fork support (R11) and the
 * `SESSION_LOG_CORRUPT` guard (R7/E13). Every test uses a temp database file
 * removed afterwards.
 */

const cleanups: (() => void)[] = []

function tempDbPath(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-storage-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'state.db')
}

function makeStore(): SqliteStore {
  const store = createSqliteStore(tempDbPath())
  cleanups.push(() => store.close())
  return store
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

let tick = 0
function isoTime(): string {
  tick += 1
  return new Date(Date.UTC(2026, 11, 2, 8, 0, tick)).toISOString()
}

function sessionCreated(sessionId: string): SessionEventInput {
  return { ts: isoTime(), sessionId, turnId: null, type: 'session.created', payload: { sessionId } }
}

function sessionUpdated(sessionId: string, patch: Record<string, unknown>): SessionEventInput {
  return { ts: isoTime(), sessionId, turnId: null, type: 'session.updated', payload: { sessionId, patch } }
}

function turnStarted(sessionId: string, turnId: string): SessionEventInput {
  return { ts: isoTime(), sessionId, turnId, type: 'turn.started', payload: { turnId } }
}

function turnCompleted(sessionId: string, turnId: string): SessionEventInput {
  return {
    ts: isoTime(),
    sessionId,
    turnId,
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 12, outputTokens: 34 } },
  }
}

describe('storage migrations', () => {
  it('migrates up, down and up again on a file database', () => {
    const dbPath = tempDbPath()
    const db = drizzle(dbPath)
    const tableNames = (): string[] =>
      (
        db.$client.prepare(`SELECT "name" FROM "sqlite_master" WHERE "type" = 'table' ORDER BY "name"`).all() as {
          name: string
        }[]
      ).map((row) => row.name)

    migrate(db)
    expect(tableNames()).toEqual(expect.arrayContaining(['kv', 'session_counters', 'session_events']))

    migrateDownAll(db)
    expect(
      tableNames().filter((name) => ['kv', 'session_counters', 'session_events'].includes(name)),
    ).toEqual([])

    migrate(db)
    expect(tableNames()).toEqual(expect.arrayContaining(['kv', 'session_counters', 'session_events']))
    db.$client.close()

    // The re-created schema is usable through a fresh store on the same file.
    const store = createSqliteStore(dbPath)
    cleanups.push(() => store.close())
  })
})

describe('key-value state', () => {
  it('stores, overwrites, deletes and lists entries', async () => {
    const store = makeStore()
    await store.set('a/one', { n: 1 })
    await store.set('a/two', ['x', { deep: true }])
    await store.set('b/one', null)

    expect(await store.get('a/one')).toEqual({ n: 1 })
    expect(await store.get('a/two')).toEqual(['x', { deep: true }])
    expect(await store.get('b/one')).toBeNull()
    expect(await store.get('missing')).toBeNull()

    await store.set('a/one', { n: 2 })
    expect(await store.get('a/one')).toEqual({ n: 2 })

    expect(await store.delete('a/one')).toBe(true)
    expect(await store.delete('a/one')).toBe(false)

    expect(await store.list('a/')).toEqual(['a/two'])
    expect(await store.list('')).toEqual(['a/two', 'b/one'])
    expect(await store.list('zzz/')).toEqual([])
  })

  it('setIfAbsent inserts once per key and never overwrites the winner (2026-12-30 安全审查)', async () => {
    const store = makeStore()
    // A fresh key is created by this caller (INSERT … ON CONFLICT DO NOTHING).
    await expect(store.setIfAbsent('webhooks/event/wh_1/evt-1', { at: 't1' })).resolves.toBe(true)
    // A second caller of the same key loses and leaves the value untouched.
    await expect(store.setIfAbsent('webhooks/event/wh_1/evt-1', { at: 't2' })).resolves.toBe(false)
    expect(await store.get('webhooks/event/wh_1/evt-1')).toEqual({ at: 't1' })
    // After a delete the key is claimable again; other keys stay independent.
    expect(await store.delete('webhooks/event/wh_1/evt-1')).toBe(true)
    await expect(store.setIfAbsent('webhooks/event/wh_1/evt-1', { at: 't3' })).resolves.toBe(true)
    await expect(store.setIfAbsent('webhooks/event/wh_1/evt-2', 7)).resolves.toBe(true)
    expect(await store.get('webhooks/event/wh_1/evt-1')).toEqual({ at: 't3' })
    expect(await store.get('webhooks/event/wh_1/evt-2')).toBe(7)
  })
})

describe('session log', () => {
  it('assigns monotonic seqs under concurrent appends and across restarts', async () => {
    const dbPath = tempDbPath()
    const first = createSqliteStore(dbPath)
    cleanups.push(() => first.close())

    const inputs = [
      sessionCreated('s_1'),
      sessionUpdated('s_1', { title: 'one' }),
      sessionUpdated('s_1', { title: 'two' }),
      turnStarted('s_1', 't_1'),
      turnCompleted('s_1', 't_1'),
      turnStarted('s_1', 't_2'),
      turnCompleted('s_1', 't_2'),
      sessionUpdated('s_1', { title: 'three' }),
      turnStarted('s_1', 't_3'),
      turnCompleted('s_1', 't_3'),
    ]
    const seqs = await Promise.all(inputs.map((input) => first.append('s_1', input)))
    expect([...seqs].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    const frames = await first.read('s_1')
    expect(frames.map((frame) => frame.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

    // E12: after a restart the counter continues from the stored maximum.
    first.close()
    const second = createSqliteStore(dbPath)
    cleanups.push(() => second.close())
    expect(await second.append('s_1', sessionUpdated('s_1', { title: 'after restart' }))).toBe(11)
  })

  it('keeps the seq counter on truncate (S-04 R4/E7)', async () => {
    const store = makeStore()
    await store.append('s_1', sessionCreated('s_1'))
    await store.append('s_1', turnStarted('s_1', 't_1'))
    await store.append('s_1', turnCompleted('s_1', 't_1'))

    await store.truncate('s_1', 1)
    const frames = await store.read('s_1')
    expect(frames.map((frame) => frame.seq)).toEqual([1])

    expect(await store.append('s_1', sessionUpdated('s_1', { rewoundToSeq: 1 }))).toBe(4)
  })

  it('reads with afterSeq and unknown sessions (R17)', async () => {
    const store = makeStore()
    await store.append('s_1', sessionCreated('s_1'))
    await store.append('s_1', turnStarted('s_1', 't_1'))
    await store.append('s_1', turnCompleted('s_1', 't_1'))

    expect((await store.read('s_1', { afterSeq: 1 })).map((frame) => frame.seq)).toEqual([2, 3])
    expect(await store.read('s_1', { afterSeq: 3 })).toEqual([])
    expect(await store.read('ghost')).toEqual([])
  })

  it('copies a prefix into a fresh session and rejects merging (R11)', async () => {
    const store = makeStore()
    const created = sessionCreated('s_1')
    const started = turnStarted('s_1', 't_1')
    await store.append('s_1', created)
    await store.append('s_1', started)
    await store.append('s_1', turnCompleted('s_1', 't_1'))

    expect(await store.copy('s_1', 's_2', { throughSeq: 2 })).toBe(2)
    const copied = await store.read('s_2')
    expect(copied.map((frame) => frame.seq)).toEqual([1, 2])
    expect(copied.map((frame) => frame.sessionId)).toEqual(['s_2', 's_2'])
    expect(copied.map((frame) => frame.ts)).toEqual([created.ts, started.ts])

    // A fork never merges: an existing target log is rejected.
    await expect(store.copy('s_1', 's_2')).rejects.toMatchObject({ code: 'SESSION_EXISTS' })

    expect(await store.copy('s_1', 's_3')).toBe(3)
    expect((await store.read('s_3')).length).toBe(3)
  })

  it('rejects corrupt frames on read with SESSION_LOG_CORRUPT (R7/E13)', async () => {
    const dbPath = tempDbPath()
    const store = createSqliteStore(dbPath)
    cleanups.push(() => store.close())
    await store.append('s_1', sessionCreated('s_1'))
    await store.append('s_1', turnStarted('s_1', 't_1'))

    // Plant corruption through a second connection, bypassing the port.
    const raw = drizzle(dbPath)
    cleanups.push(() => raw.$client.close())
    raw.$client
      .prepare('INSERT INTO "session_events" ("session_id", "seq", "ts", "frame") VALUES (?, ?, ?, ?)')
      .run('s_1', 3, isoTime(), 'not-json{{')
    await expect(store.read('s_1')).rejects.toMatchObject({ code: 'SESSION_LOG_CORRUPT' })

    // Valid JSON that is not a valid frame must fail the same way.
    raw.$client
      .prepare('UPDATE "session_events" SET "frame" = ? WHERE "session_id" = ? AND "seq" = ?')
      .run('{"seq":3}', 's_1', 3)
    await expect(store.read('s_1')).rejects.toMatchObject({ code: 'SESSION_LOG_CORRUPT' })
  })

  it('drops log and counter on deleteSession; unknown sessions are a no-op (R21)', async () => {
    const store = makeStore()
    await store.append('s_1', sessionCreated('s_1'))
    await store.append('s_1', turnStarted('s_1', 't_1'))

    await store.deleteSession('s_1')
    expect(await store.read('s_1')).toEqual([])
    // The counter is gone with the log: the id could start over at 1 (R21).
    expect(await store.append('s_1', sessionCreated('s_1'))).toBe(1)

    await expect(store.deleteSession('ghost')).resolves.toBeUndefined()
  })

  it('lists the distinct session ids that hold frames, sorted', async () => {
    const store = makeStore()
    expect(await store.listSessions()).toEqual([])
    await store.append('s_2', sessionCreated('s_2'))
    await store.append('s_1', sessionCreated('s_1'))
    await store.append('s_1', turnStarted('s_1', 't_1'))
    expect(await store.listSessions()).toEqual(['s_1', 's_2'])

    await store.deleteSession('s_2')
    expect(await store.listSessions()).toEqual(['s_1'])
  })
})
