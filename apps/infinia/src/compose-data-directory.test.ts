import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { DataError } from '@infinia/v2-agent'
import { afterEach, describe, expect, it } from 'vitest'

import { readDataDirectoryState, requestDataDirMove, resolveDataDir } from './compose/data-directory.js'

/**
 * Changing the data directory (specs/settings E42, card 灰色设置): the
 * request file in the base directory moves the data at the next boot, before
 * the store opens.
 */

const roots: string[] = []

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-data-dir-'))
  roots.push(dir)
  return dir
}

function seedData(dir: string): void {
  mkdirSync(join(dir, 'logs'), { recursive: true })
  writeFileSync(join(dir, 'infinia.sqlite'), 'db')
  writeFileSync(join(dir, 'logs', 'infinia.jsonl'), '{}\n')
}

describe('requestDataDirMove (specs/settings E42)', () => {
  it('records the request and answers pending until the next boot', () => {
    const base = tempDir()
    seedData(base)
    const target = join(tempDir(), 'moved')
    requestDataDirMove(base, base, target)
    expect(readDataDirectoryState(base)).toEqual({ pending: target, error: null })
    // Nothing has moved yet: the live data stays where it is.
    expect(existsSync(join(target, 'infinia.sqlite'))).toBe(false)
  })

  it('refuses a relative path, a nested directory and an unwritable one', () => {
    const base = tempDir()
    seedData(base)
    const inside = join(base, 'nested')
    for (const bad of ['relative/dir', base, inside]) {
      expect(() => requestDataDirMove(base, base, bad)).toThrow(DataError)
    }
    const parentOfBase = join(base, '..')
    expect(() => requestDataDirMove(base, base, parentOfBase)).toThrow(DataError)
    // A plain file where a directory should be: nothing can be written below it.
    const occupied = join(tempDir(), 'occupied')
    writeFileSync(occupied, 'x')
    expect(() => requestDataDirMove(base, base, join(occupied, 'deeper'))).toThrow(DataError)
    expect(readDataDirectoryState(base).pending).toBeNull()
  })
})

describe('resolveDataDir (specs/settings E42)', () => {
  it('moves the data at boot, follows the pointer afterwards and keeps the old copy', () => {
    const base = tempDir()
    seedData(base)
    const target = join(tempDir(), 'moved')
    requestDataDirMove(base, base, target)

    expect(resolveDataDir(base)).toBe(target)
    expect(readFileSync(join(target, 'infinia.sqlite'), 'utf8')).toBe('db')
    expect(readFileSync(join(target, 'logs', 'infinia.jsonl'), 'utf8')).toBe('{}\n')
    // Only data is copied — the request/pointer files stay in the base directory.
    expect(readdirSync(target).sort()).toEqual(['infinia.sqlite', 'logs'])
    // The request is consumed, the old copy stays as the fallback.
    expect(existsSync(join(base, 'migrate-data-dir.json'))).toBe(false)
    expect(readFileSync(join(base, 'infinia.sqlite'), 'utf8')).toBe('db')

    // A later boot needs no request: the pointer alone decides.
    writeFileSync(join(target, 'marker'), 'later')
    expect(resolveDataDir(base)).toBe(target)
  })

  it('falls back to the previous directory and records why when the move fails', () => {
    const base = tempDir()
    seedData(base)
    // The target exists as a plain file: nothing can be copied into it.
    const target = join(tempDir(), 'occupied')
    writeFileSync(target, 'x')
    writeFileSync(join(base, 'migrate-data-dir.json'), JSON.stringify({ dir: join(target, 'child') }))
    expect(resolveDataDir(base)).toBe(base)
    const state = readDataDirectoryState(base)
    expect(state.pending).toBeNull()
    expect(state.error).toBeTypeOf('string')
    expect(existsSync(join(base, 'data-directory.json'))).toBe(false)
  })

  it('falls back to the base directory when the pointed data is gone', () => {
    const base = tempDir()
    seedData(base)
    const target = join(tempDir(), 'moved')
    requestDataDirMove(base, base, target)
    expect(resolveDataDir(base)).toBe(target)
    rmSync(target, { recursive: true, force: true })
    expect(resolveDataDir(base)).toBe(base)
  })

  it('a base directory without a request or pointer is used as is', () => {
    const base = tempDir()
    expect(resolveDataDir(base)).toBe(base)
    expect(readDataDirectoryState(base)).toEqual({ pending: null, error: null })
  })
})
