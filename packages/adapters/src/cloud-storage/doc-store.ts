/// <reference types="node" />

import { dirname } from 'node:path'

import Database from 'better-sqlite3'
import type { CloudDoc, CloudStore, JsonValue } from '@infinia/v2-protocol'

import { ensurePrivateDir, ensurePrivateFile } from '../storage/private-paths.js'

/**
 * SQLite implementation of `CloudStore` (card R10.7; the storage landing of
 * specs/store S-12 and specs/account S-24): every collection lives in one
 * `cloud_docs` table, each document carries its indexed field in `idx` and a
 * JSON-serialized value. The driver is synchronous, so every call is atomic
 * and commits before the returned promise resolves.
 */

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS cloud_docs (
  collection TEXT NOT NULL,
  key TEXT NOT NULL,
  idx TEXT,
  value TEXT NOT NULL,
  PRIMARY KEY (collection, key)
);
CREATE INDEX IF NOT EXISTS cloud_docs_idx ON cloud_docs (collection, idx);
`

const INSERT_OR_IGNORE_SQL = `INSERT INTO cloud_docs (collection, key, idx, value) VALUES (?, ?, ?, ?)
  ON CONFLICT(collection, key) DO NOTHING`
const UPSERT_SQL = `INSERT INTO cloud_docs (collection, key, idx, value) VALUES (?, ?, ?, ?)
  ON CONFLICT(collection, key) DO UPDATE SET idx = excluded.idx, value = excluded.value`
const GET_SQL = 'SELECT value FROM cloud_docs WHERE collection = ? AND key = ?'
const DELETE_SQL = 'DELETE FROM cloud_docs WHERE collection = ? AND key = ?'
const LIST_SQL = 'SELECT key, value FROM cloud_docs WHERE collection = ? ORDER BY key'
const FIND_SQL = 'SELECT key, value FROM cloud_docs WHERE collection = ? AND idx = ? ORDER BY key'

/** Shape of the rows the read statements return. */
interface DocRow {
  key: string
  value: string
}

export class SqliteDocStore implements CloudStore {
  private readonly db: Database.Database
  private readonly insertStmt: Database.Statement
  private readonly putStmt: Database.Statement
  private readonly getStmt: Database.Statement
  private readonly deleteStmt: Database.Statement
  private readonly listStmt: Database.Statement
  private readonly findStmt: Database.Statement

  constructor(db: Database.Database) {
    this.db = db
    this.insertStmt = db.prepare(INSERT_OR_IGNORE_SQL)
    this.putStmt = db.prepare(UPSERT_SQL)
    this.getStmt = db.prepare(GET_SQL)
    this.deleteStmt = db.prepare(DELETE_SQL)
    this.listStmt = db.prepare(LIST_SQL)
    this.findStmt = db.prepare(FIND_SQL)
  }

  async insert(collection: string, key: string, value: JsonValue, index?: string): Promise<boolean> {
    const result = this.insertStmt.run(collection, key, index ?? null, JSON.stringify(value))
    return result.changes === 1
  }

  async put(collection: string, key: string, value: JsonValue, index?: string): Promise<void> {
    // The upsert replaces both value and index; a missing index clears it.
    this.putStmt.run(collection, key, index ?? null, JSON.stringify(value))
  }

  async get(collection: string, key: string): Promise<JsonValue | null> {
    const row = this.getStmt.get(collection, key) as { value: string } | undefined
    if (row === undefined) return null
    return JSON.parse(row.value) as JsonValue
  }

  async delete(collection: string, key: string): Promise<boolean> {
    return this.deleteStmt.run(collection, key).changes === 1
  }

  async list(collection: string): Promise<CloudDoc[]> {
    const rows = this.listStmt.all(collection) as DocRow[]
    return rows.map((row) => ({ key: row.key, value: JSON.parse(row.value) as JsonValue }))
  }

  async find(collection: string, index: string): Promise<CloudDoc[]> {
    const rows = this.findStmt.all(collection, index) as DocRow[]
    return rows.map((row) => ({ key: row.key, value: JSON.parse(row.value) as JsonValue }))
  }

  /** Close the underlying connection; the store is unusable afterwards. */
  close(): void {
    this.db.close()
  }
}

/** Open (creating) the document database at `path` and return the store. */
export function createSqliteDocStore(path: string): SqliteDocStore {
  // 〔2026-12-29 补 · 安全审查〕 accounts, password hashes and email tokens:
  // private to the owning account, on every open.
  if (path !== ':memory:') ensurePrivateDir(dirname(path))
  const db = new Database(path)
  if (path !== ':memory:') ensurePrivateFile(path)
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  db.exec(SCHEMA_SQL)
  return new SqliteDocStore(db)
}
