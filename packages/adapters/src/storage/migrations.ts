/**
 * Migration files (card R2.3): ordered schema migrations with explicit down
 * statements. They live as TypeScript so both directions share one source of
 * truth next to the Drizzle `schema.ts` they mirror; `drizzle.config.ts`
 * keeps drizzle-kit pointed at that schema for parity checks and future
 * generation (drizzle-kit has no down generation, which is why the SQL is
 * carried here). `migrator.ts` applies each migration inside a transaction
 * and records applied ids in the `infinia_migrations` bookkeeping table.
 */

export interface StorageMigration {
  /** Stable id recorded in the bookkeeping table; applied in list order. */
  readonly id: string
  /** Forward SQL, one statement per entry (each executed separately). */
  readonly statements: readonly string[]
  /** Reverse SQL; `migrateDownAll` runs these newest migration first. */
  readonly downStatements: readonly string[]
}

export const STORAGE_MIGRATIONS: readonly StorageMigration[] = [
  {
    id: '0001_init',
    statements: [
      `CREATE TABLE "kv" (
  "key" text PRIMARY KEY NOT NULL,
  "value" text NOT NULL,
  "updated_at" text NOT NULL
)`,
      `CREATE TABLE "session_events" (
  "session_id" text NOT NULL,
  "seq" integer NOT NULL,
  "ts" text NOT NULL,
  "frame" text NOT NULL,
  PRIMARY KEY ("session_id", "seq")
)`,
      `CREATE TABLE "session_counters" (
  "session_id" text PRIMARY KEY NOT NULL,
  "last_seq" integer NOT NULL
)`,
    ],
    downStatements: [`DROP TABLE "session_counters"`, `DROP TABLE "session_events"`, `DROP TABLE "kv"`],
  },
]
