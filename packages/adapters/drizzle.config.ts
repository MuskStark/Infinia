import { defineConfig } from 'drizzle-kit'

/**
 * drizzle-kit configuration (card R2.3): points at the Drizzle schema for
 * parity checks and future migration generation. Runtime migrations are the
 * explicit up/down lists in `src/storage/migrations.ts` applied by
 * `migrate`/`migrateDownAll` (see `src/storage/migrator.ts`) — drizzle-kit
 * cannot generate a down path, which is why the SQL is carried there.
 */
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/storage/schema.ts',
  out: './src/storage/drizzle',
})
