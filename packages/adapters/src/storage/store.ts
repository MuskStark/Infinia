/// <reference types="node" />

import { dirname } from 'node:path'

import { and, asc, eq, gt, gte, lte } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import type { Database } from 'better-sqlite3'
import {
  EventSchema,
  type CounterSeed,
  type Event,
  type JsonValue,
  type StoreCopyOptions,
  type StorePort,
  type StoreReadOptions,
  type SessionEventInput,
} from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import { migrate, type SqliteDatabase } from './migrator.js'
import { kvTable, sessionCountersTable, sessionEventsTable } from './schema.js'
import { nextCounterOnClient } from './counter-store.js'
import { ensurePrivateDir, ensurePrivateFile } from './private-paths.js'

/**
 * SQLite implementation of `StorePort` (card R2.3, specs/session S-04):
 * key-value state plus the append-only session log on better-sqlite3 via
 * Drizzle. The driver is synchronous, so every transaction commits before
 * the method resolves — the returned `seq` is never re-issued, across
 * concurrent appends and restarts alike (R3/R4).
 */

const INSERT_FRAME_SQL =
  'INSERT INTO "session_events" ("session_id", "seq", "ts", "frame") VALUES (?, ?, ?, ?)'
const UPSERT_COUNTER_SQL = `INSERT INTO "session_counters" ("session_id", "last_seq") VALUES (?, ?)
  ON CONFLICT ("session_id") DO UPDATE SET "last_seq" = "excluded"."last_seq"`

interface FrameRow {
  seq: number
  frame: string
}

/** Parse and validate one stored frame; corruption is never returned (R7). */
function parseFrame(row: FrameRow): Event {
  let parsed: unknown
  try {
    parsed = JSON.parse(row.frame) as unknown
  } catch {
    throw new AdapterError('SESSION_LOG_CORRUPT', `invalid frame at seq ${row.seq}`)
  }
  const checked = EventSchema.safeParse(parsed)
  if (!checked.success) {
    throw new AdapterError('SESSION_LOG_CORRUPT', `invalid frame at seq ${row.seq}`)
  }
  return checked.data
}

export class SqliteStore implements StorePort {
  private readonly db: SqliteDatabase

  constructor(db: SqliteDatabase) {
    this.db = db
  }

  /** Atomic read-modify-write counter (one SQLite transaction per call). */
  async nextCounter(name: string, seed?: CounterSeed): Promise<number> {
    return nextCounterOnClient(this.db.$client, name, seed)
  }

  /** Close the underlying connection; the store is unusable afterwards. */
  close(): void {
    this.db.$client.close()
  }

  async get(key: string): Promise<JsonValue | null> {
    const row = this.db
      .select({ value: kvTable.value })
      .from(kvTable)
      .where(eq(kvTable.key, key))
      .get()
    if (row === undefined) return null
    return JSON.parse(row.value) as JsonValue
  }

  async set(key: string, value: JsonValue): Promise<void> {
    const now = new Date().toISOString()
    const serialized = JSON.stringify(value)
    this.db
      .insert(kvTable)
      .values({ key, value: serialized, updatedAt: now })
      .onConflictDoUpdate({ target: kvTable.key, set: { value: serialized, updatedAt: now } })
      .run()
  }

  /**
   * Atomic insert (2026-12-30 安全审查, S-11 R17): one
   * `INSERT … ON CONFLICT ("key") DO NOTHING` statement on the kv table's
   * unique key — the driver is synchronous, so the statement commits before
   * resolving and of any number of concurrent callers of one key exactly one
   * sees `changes > 0`.
   */
  async setIfAbsent(key: string, value: JsonValue): Promise<boolean> {
    const result = this.db
      .insert(kvTable)
      .values({ key, value: JSON.stringify(value), updatedAt: new Date().toISOString() })
      .onConflictDoNothing({ target: kvTable.key })
      .run()
    return result.changes > 0
  }

  async delete(key: string): Promise<boolean> {
    const result = this.db.delete(kvTable).where(eq(kvTable.key, key)).run()
    return result.changes > 0
  }

  async list(prefix: string): Promise<string[]> {
    const rows = this.db
      .select({ key: kvTable.key })
      .from(kvTable)
      .where(gte(kvTable.key, prefix))
      .orderBy(asc(kvTable.key))
      .all()
    const keys: string[] = []
    for (const row of rows) {
      if (!row.key.startsWith(prefix)) break
      keys.push(row.key)
    }
    return keys
  }

  async append(sessionId: string, event: SessionEventInput): Promise<number> {
    const client = this.db.$client
    const assignSeq = client.transaction(() => {
      const next = this.readLastSeq(client, sessionId) + 1
      const frame: Event = { ...event, seq: next, sessionId }
      const checked = EventSchema.safeParse(frame)
      if (!checked.success) {
        throw new AdapterError('SESSION_LOG_CORRUPT', `refusing to append an invalid frame at seq ${next}`)
      }
      client
        .prepare(INSERT_FRAME_SQL)
        .run(sessionId, next, checked.data.ts, JSON.stringify(checked.data))
      client.prepare(UPSERT_COUNTER_SQL).run(sessionId, next)
      return next
    })
    return assignSeq()
  }

  async read(sessionId: string, options?: StoreReadOptions): Promise<Event[]> {
    const afterSeq = options?.afterSeq
    const rows = this.db
      .select({ seq: sessionEventsTable.seq, frame: sessionEventsTable.frame })
      .from(sessionEventsTable)
      .where(
        afterSeq === undefined
          ? eq(sessionEventsTable.sessionId, sessionId)
          : and(eq(sessionEventsTable.sessionId, sessionId), gt(sessionEventsTable.seq, afterSeq)),
      )
      .orderBy(asc(sessionEventsTable.seq))
      .all()
    return rows.map(parseFrame)
  }

  async truncate(sessionId: string, throughSeq: number): Promise<void> {
    // Frames past `throughSeq` go; the counter stays (S-04 R4/E7).
    this.db
      .delete(sessionEventsTable)
      .where(and(eq(sessionEventsTable.sessionId, sessionId), gt(sessionEventsTable.seq, throughSeq)))
      .run()
  }

  async copy(fromSessionId: string, toSessionId: string, options?: StoreCopyOptions): Promise<number> {
    const throughSeq = options?.throughSeq
    const client = this.db.$client
    const perform = client.transaction(() => {
      this.assertTargetFree(client, toSessionId)
      const rows = this.db
        .select({ seq: sessionEventsTable.seq, frame: sessionEventsTable.frame })
        .from(sessionEventsTable)
        .where(
          throughSeq === undefined
            ? eq(sessionEventsTable.sessionId, fromSessionId)
            : and(
                eq(sessionEventsTable.sessionId, fromSessionId),
                lte(sessionEventsTable.seq, throughSeq),
              ),
        )
        .orderBy(asc(sessionEventsTable.seq))
        .all()
      let seq = 0
      for (const row of rows) {
        seq += 1
        const frame = parseFrame(row)
        const rewritten: Event = { ...frame, seq, sessionId: toSessionId }
        client.prepare(INSERT_FRAME_SQL).run(toSessionId, seq, rewritten.ts, JSON.stringify(rewritten))
      }
      client.prepare(UPSERT_COUNTER_SQL).run(toSessionId, seq)
      return seq
    })
    return perform()
  }

  async deleteSession(sessionId: string): Promise<void> {
    const client = this.db.$client
    const drop = client.transaction(() => {
      // The log and the seq counter go together (S-04 R21).
      client.prepare('DELETE FROM "session_events" WHERE "session_id" = ?').run(sessionId)
      client.prepare('DELETE FROM "session_counters" WHERE "session_id" = ?').run(sessionId)
    })
    drop()
  }

  async listSessions(): Promise<string[]> {
    // Distinct ids straight from the frame table, sorted ascending.
    const rows = this.db.$client
      .prepare('SELECT DISTINCT "session_id" FROM "session_events" ORDER BY "session_id"')
      .all() as { session_id: string }[]
    return rows.map((row) => row.session_id)
  }

  // --- internals ----------------------------------------------------------

  /** Counter first (R4); without one, derive from the frames so a
   * hand-migrated log cannot re-issue a seq. */
  private readLastSeq(client: Database, sessionId: string): number {
    const counter = client
      .prepare('SELECT "last_seq" FROM "session_counters" WHERE "session_id" = ?')
      .get(sessionId) as { last_seq: number } | undefined
    if (counter !== undefined) return counter.last_seq
    const top = client
      .prepare('SELECT MAX("seq") AS "top" FROM "session_events" WHERE "session_id" = ?')
      .get(sessionId) as { top: number | null } | undefined
    return top?.top ?? 0
  }

  private assertTargetFree(client: Database, sessionId: string): void {
    const frame = client
      .prepare('SELECT "seq" FROM "session_events" WHERE "session_id" = ? LIMIT 1')
      .get(sessionId) as { seq: number } | undefined
    const counter = client
      .prepare('SELECT "last_seq" FROM "session_counters" WHERE "session_id" = ?')
      .get(sessionId) as { last_seq: number } | undefined
    if (frame !== undefined || counter !== undefined) {
      throw new AdapterError('SESSION_EXISTS', `copy target '${sessionId}' already has a log`)
    }
  }
}

/** Open (creating) the database at `path`, migrate it and return the store. */
export function createSqliteStore(path: string): SqliteStore {
  // 〔2026-12-29 补 · 安全审查〕 the file holds provider keys and webhook
  // secrets in plaintext: private to the owning account, on every open.
  if (path !== ':memory:') ensurePrivateDir(dirname(path))
  const db = drizzle(path)
  if (path !== ':memory:') ensurePrivateFile(path)
  migrate(db)
  return new SqliteStore(db)
}
