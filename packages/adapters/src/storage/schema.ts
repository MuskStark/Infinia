import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Drizzle schema (plan §2.1 adapters/src/storage, card R2.3): key-value
 * state, the append-only session log (plan §3.7, S-04) and the persisted
 * seq counters. `drizzle.config.ts` points drizzle-kit at this file for
 * parity checks; `migrations.ts` carries the matching SQL (hand-written so a
 * `down` path exists — drizzle-kit cannot generate one).
 */

/** Key-value state: `value` holds a JSON document, `updated_at` a UTC ISO string. */
export const kvTable = sqliteTable('kv', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
})

/** One §3.3 frame per row; `frame` is the full `{seq, ts, sessionId, ...}` JSON. */
export const sessionEventsTable = sqliteTable(
  'session_events',
  {
    sessionId: text('session_id').notNull(),
    seq: integer('seq').notNull(),
    ts: text('ts').notNull(),
    frame: text('frame').notNull(),
  },
  (table) => [primaryKey({ columns: [table.sessionId, table.seq] })],
)

/**
 * Persisted per-session seq high-water mark (S-04 R4): `truncate` removes
 * frames but never rewinds this counter, so post-rewind appends continue
 * from the pre-truncation maximum (spec E7).
 */
export const sessionCountersTable = sqliteTable('session_counters', {
  sessionId: text('session_id').primaryKey(),
  lastSeq: integer('last_seq').notNull(),
})
