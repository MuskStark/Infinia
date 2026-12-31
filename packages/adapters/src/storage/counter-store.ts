/// <reference types="node" />

import type { Database } from 'better-sqlite3'
import type { CounterSeed } from '@infinia/v2-protocol'

/**
 * The atomic counter (specs/workflow R30-R31, specs/runs R18〔2026-12-29 补 ·
 * 安全审查〕) behind `SqliteStore.nextCounter`: the run index, the schedule
 * audit seq and the webhook ledger counters all need a read-modify-write that
 * cannot interleave. It realizes the port contract literally — the counter's
 * state is the JSON number stored at key `name`, so a legacy sequence key
 * written by older code is adopted automatically and the value survives
 * restarts.
 */

const SELECT_COUNTER_SQL = 'SELECT "value" FROM "kv" WHERE "key" = ?'
const UPSERT_COUNTER_SQL = `INSERT INTO "kv" ("key", "value", "updated_at") VALUES (?, ?, ?)
  ON CONFLICT ("key") DO UPDATE SET "value" = "excluded"."value", "updated_at" = "excluded"."updated_at"`

/** A finite non-negative integer stored under a counter key (port contract). */
function counterValueOf(raw: string | undefined): number | null {
  if (raw === undefined) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    return null
  }
  return typeof parsed === 'number' && Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

function isCounterSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/**
 * Transactional `nextCounter` over the raw better-sqlite3 client (what
 * `SqliteStore.nextCounter` delegates to). The driver is synchronous,
 * so the read-modify-write inside one transaction commits before resolving
 * and concurrent callers each get a distinct value.
 */
export async function nextCounterOnClient(client: Database, name: string, seed?: CounterSeed): Promise<number> {
  const statement = client.prepare(SELECT_COUNTER_SQL).get(name) as { value: string } | undefined
  const existing = counterValueOf(statement?.value)
  // An absent counter adopts the seed; the lazy fallback runs before the
  // transaction (it may await) and is discarded if a concurrent caller
  // created the counter meanwhile — the transaction re-reads either way.
  const seedValue =
    existing !== null || seed === undefined
      ? null
      : typeof seed === 'function'
        ? await seed()
        : seed
  const step = client.transaction(() => {
    const row = client.prepare(SELECT_COUNTER_SQL).get(name) as { value: string } | undefined
    const current = counterValueOf(row?.value)
    const base = current ?? (seedValue !== null && isCounterSeed(seedValue) ? seedValue : 0)
    const next = base + 1
    client.prepare(UPSERT_COUNTER_SQL).run(name, JSON.stringify(next), new Date().toISOString())
    return next
  })
  return step()
}
