/// <reference types="node" />

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createFileLogSource } from './source.js'
import { LOG_FILE_NAME, LOG_ROTATED_NAME } from './logger.js'

/**
 * S-14 R21/R23/R26 at the file-source level: valid-entry indexes over the
 * current JSONL file, corrupt lines skipped on read (E31) and the window
 * semantics of `readAfter`. The retention write (`pruneBefore`, specs/
 * settings R41) rewrites both generations.
 */

const roots: string[] = []

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) rmSync(root, { recursive: true, force: true })
  }
})

function writeLog(lines: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'infinia-logsrc-'))
  roots.push(root)
  const logsDir = join(root, 'logs')
  mkdirSync(logsDir, { recursive: true })
  writeFileSync(join(logsDir, LOG_FILE_NAME), `${lines.join('\n')}\n`, 'utf8')
  return logsDir
}

function line(index: number, ts = '2026-12-03T08:00:00.000Z'): string {
  return JSON.stringify({
    ts,
    level: 'info',
    scope: 'test',
    message: `m${index}`,
  })
}

describe('createFileLogSource', () => {
  it('E31: readAll skips corrupt lines and returns the rest oldest first', async () => {
    const logsDir = writeLog([line(0), '{oops', line(2)])
    const source = createFileLogSource({ logsDir })
    const entries = await source.readAll()
    expect(entries.map((entry) => entry.message)).toEqual(['m0', 'm2'])
  })

  it('readAfter returns the newest window strictly before the cursor, oldest first', async () => {
    const logsDir = writeLog([line(0), line(1), line(2), line(3)])
    const source = createFileLogSource({ logsDir })
    const page = await source.readAfter('4', 2)
    expect(page.entries.map((entry) => entry.message)).toEqual(['m2', 'm3'])
    expect(page.nextCursor).toBe('2')
    const head = await source.readAfter('2', 2)
    expect(head.entries.map((entry) => entry.message)).toEqual(['m0', 'm1'])
    expect(head.nextCursor).toBeNull()
    const empty = await source.readAfter('0', 2)
    expect(empty.entries).toEqual([])
    expect(empty.nextCursor).toBeNull()
  })

  it('a missing log file reads as empty', async () => {
    const root = mkdtempSync(join(tmpdir(), 'infinia-logsrc-empty-'))
    roots.push(root)
    const logsDir = join(root, 'logs')
    mkdirSync(logsDir, { recursive: true })
    const source = createFileLogSource({ logsDir })
    expect(await source.readAll()).toEqual([])
    const page = await source.readAfter('0', 10)
    expect(page.entries).toEqual([])
    expect(page.nextCursor).toBeNull()
  })

  it('entries that are valid JSON but not LogEntries are skipped too', async () => {
    const logsDir = writeLog([JSON.stringify({ hello: 1 }), line(1)])
    const source = createFileLogSource({ logsDir })
    const entries = await source.readAll()
    expect(entries.map((entry) => entry.message)).toEqual(['m1'])
  })

  // Retention (specs/settings R41, 数据设置接线卡): entries older than the
  // cutoff are rewritten away across both generations.
  it('pruneBefore rewrites both generations and reports the removed count', async () => {
    const logsDir = writeLog([line(0, '2026-12-01T00:00:00.000Z'), line(1, '2026-12-13T00:00:00.000Z')])
    // A rotated generation entirely older than the cutoff.
    writeFileSync(join(logsDir, LOG_ROTATED_NAME), `${line(9, '2026-11-01T00:00:00.000Z')}\n`, 'utf8')
    const source = createFileLogSource({ logsDir })
    const removed = await source.pruneBefore('2026-12-10T00:00:00.000Z')
    expect(removed).toBe(2)
    const current = JSON.parse(readFileSync(join(logsDir, LOG_FILE_NAME), 'utf8').trim())
    expect(current.message).toBe('m1')
    expect(existsSync(join(logsDir, LOG_ROTATED_NAME))).toBe(false)
    // The read path agrees.
    expect((await source.readAll()).map((entry) => entry.message)).toEqual(['m1'])
  })

  it('pruneBefore keeps a mixed rotated generation and a no-op removes nothing', async () => {
    const logsDir = writeLog([line(1, '2026-12-13T00:00:00.000Z')])
    writeFileSync(
      join(logsDir, LOG_ROTATED_NAME),
      `${line(8, '2026-11-01T00:00:00.000Z')}\n${line(7, '2026-12-12T00:00:00.000Z')}\n`,
      'utf8',
    )
    const source = createFileLogSource({ logsDir })
    // A cutoff older than everything keeps both generations — no rewrite.
    expect(await source.pruneBefore('2026-10-01T00:00:00.000Z')).toBe(0)
    expect(await source.pruneBefore('2026-12-11T00:00:00.000Z')).toBe(1)
    const rotated = readFileSync(join(logsDir, LOG_ROTATED_NAME), 'utf8').trim()
    expect(JSON.parse(rotated).message).toBe('m7')
  })
})
