/// <reference types="node" />

import { chmodSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createSqliteDocStore } from '../cloud-storage/doc-store.js'
import { createSqliteStore } from './store.js'

/**
 * 〔2026-12-29 补 · 安全审查〕 both SQLite stores hold plaintext credentials
 * (provider keys, webhook secrets, account hashes): the database file is
 * `0600` and its directory `0700`, on first creation and on the reopen of a
 * file an older version left world-readable.
 */

const cleanups: (() => void)[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'infinia-private-store-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const mode = (target: string): number => statSync(target).mode & 0o777

describe('sqlite stores are private to the owning account', () => {
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
  })

  it('creates the KV store file 0600 in a 0700 directory under the default umask', () => {
    const file = path.join(tempDir(), 'state', 'infinia.sqlite')
    const store = createSqliteStore(file)
    cleanups.push(() => store.close())
    expect(mode(path.dirname(file))).toBe(0o700)
    expect(mode(file)).toBe(0o600)
  })

  it('repairs a world-readable database and directory left by an older version', () => {
    const dir = tempDir()
    const file = path.join(dir, 'infinia.sqlite')
    const first = createSqliteStore(file)
    first.close()
    chmodSync(dir, 0o755)
    chmodSync(file, 0o644)
    const reopened = createSqliteStore(file)
    cleanups.push(() => reopened.close())
    expect(mode(dir)).toBe(0o700)
    expect(mode(file)).toBe(0o600)
  })

  it('applies the same modes to the cloud document store', () => {
    const file = path.join(tempDir(), 'nested', 'cloud.sqlite')
    const store = createSqliteDocStore(file)
    cleanups.push(() => store.close())
    expect(mode(path.dirname(file))).toBe(0o700)
    expect(mode(file)).toBe(0o600)
  })
})
