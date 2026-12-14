import type { Database } from 'better-sqlite3'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'

import { STORAGE_MIGRATIONS } from './migrations.js'

/**
 * Migrator (card R2.3): applies `STORAGE_MIGRATIONS` idempotently and
 * reverses them (`migrateDownAll`) inside better-sqlite3 transactions,
 * tracking applied ids in the `infinia_migrations` table. The better-sqlite3
 * driver is synchronous, so a migration is fully persisted when the call
 * returns.
 */

/** A drizzle database over better-sqlite3 as produced by `drizzle(path)`. */
export type SqliteDatabase = BetterSQLite3Database<Record<string, never>> & {
  $client: Database
}

const MIGRATIONS_TABLE = 'infinia_migrations'

/** Apply every pending forward migration, oldest first. */
export function migrate(db: SqliteDatabase): void {
  const client = db.$client
  ensureBookkeeping(client)
  const done = appliedIds(client)
  for (const migration of STORAGE_MIGRATIONS) {
    if (done.has(migration.id)) continue
    const apply = client.transaction(() => {
      for (const statement of migration.statements) client.exec(statement)
      markApplied(client, migration.id)
    })
    apply()
  }
}

/** Reverse every applied migration, newest first, leaving the schema empty. */
export function migrateDownAll(db: SqliteDatabase): void {
  const client = db.$client
  ensureBookkeeping(client)
  const done = appliedIds(client)
  for (const migration of [...STORAGE_MIGRATIONS].reverse()) {
    if (!done.has(migration.id)) continue
    const revert = client.transaction(() => {
      for (const statement of migration.downStatements) client.exec(statement)
      client.prepare(`DELETE FROM "${MIGRATIONS_TABLE}" WHERE "id" = ?`).run(migration.id)
    })
    revert()
  }
}

function ensureBookkeeping(client: Database): void {
  client.exec(`CREATE TABLE IF NOT EXISTS "${MIGRATIONS_TABLE}" (
  "id" text PRIMARY KEY NOT NULL,
  "applied_at" text NOT NULL
)`)
}

function appliedIds(client: Database): Set<string> {
  const rows = client.prepare(`SELECT "id" FROM "${MIGRATIONS_TABLE}"`).all() as { id: string }[]
  return new Set(rows.map((row) => row.id))
}

function markApplied(client: Database, id: string): void {
  client
    .prepare(`INSERT INTO "${MIGRATIONS_TABLE}" ("id", "applied_at") VALUES (?, ?)`)
    .run(id, new Date().toISOString())
}
