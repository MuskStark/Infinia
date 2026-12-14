import { describe, expect, it } from 'vitest'

import type { LogEntry, LogLevel } from '@infinia/v2-protocol'

import { DEFAULT_LOG_LIMIT, LogError, LogService } from './service.js'
import type { LogSource } from './service.js'

/**
 * S-14 examples E23–E26 and R23–R25 at the service level: newest-first
 * pages over an injected `LogSource`, the R24 severity roll-up, the S-15 R5
 * limit clamping and the positional cursor.
 */

function entry(index: number, level: LogLevel, message = `m${index}`): LogEntry {
  return { ts: '2026-12-03T08:00:00.000Z', level, scope: 'test', message }
}

/** In-memory source: entries oldest-first, the cursor is a valid-entry index. */
function memorySource(entries: LogEntry[]): LogSource {
  return {
    async readAll() {
      return [...entries]
    },
    async readAfter(cursor, limit) {
      const parsed = Number(cursor)
      const end = Math.min(Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : entries.length, entries.length)
      const start = Math.max(0, end - limit)
      return { entries: entries.slice(start, end), nextCursor: start > 0 ? String(start) : null }
    },
    // Retention (specs/settings R41) is the file adapter's concern; the
    // in-memory double here only serves the listing tests.
    async pruneBefore() {
      return 0
    },
  }
}

describe('LogService.list', () => {
  it('E23: returns the whole file newest first with nextCursor null', async () => {
    const service = new LogService({ source: memorySource([entry(0, 'info'), entry(1, 'warn')]) })
    const page = await service.list()
    expect(page.items).toEqual([entry(1, 'warn'), entry(0, 'info')])
    expect(page.nextCursor).toBeNull()
  })

  it('E24: level=warn rolls up to warn and error only', async () => {
    const service = new LogService({
      source: memorySource([
        entry(0, 'debug'),
        entry(1, 'info'),
        entry(2, 'warn'),
        entry(3, 'error'),
      ]),
    })
    const page = await service.list({ level: 'warn' })
    expect(page.items.map((item) => item.level)).toEqual(['error', 'warn'])
    expect(page.nextCursor).toBeNull()
  })

  it('E25: a level outside the four enums raises INVALID_QUERY at "level"', async () => {
    const service = new LogService({ source: memorySource([entry(0, 'info')]) })
    expect.assertions(3)
    try {
      await service.list({ level: 'fatal' as LogLevel })
    } catch (error) {
      expect(error).toBeInstanceOf(LogError)
      expect((error as LogError).code).toBe('INVALID_QUERY')
      expect((error as LogError).path).toBe('level')
    }
  })

  it('paginates oldest-first-stored entries newest first across pages', async () => {
    const entries = [entry(0, 'debug'), entry(1, 'info'), entry(2, 'warn'), entry(3, 'error')]
    const service = new LogService({ source: memorySource(entries) })
    const first = await service.list({ limit: 2 })
    expect(first.items).toEqual([entry(3, 'error'), entry(2, 'warn')])
    expect(first.nextCursor).toBe('2')
    const second = await service.list({ limit: 2, cursor: first.nextCursor ?? '' })
    expect(second.items).toEqual([entry(1, 'info'), entry(0, 'debug')])
    expect(second.nextCursor).toBeNull()
  })

  it('keeps the cursor positional while filtering, never skipping entries', async () => {
    const entries = [entry(0, 'debug'), entry(1, 'error'), entry(2, 'debug'), entry(3, 'error')]
    const service = new LogService({ source: memorySource(entries) })
    const first = await service.list({ level: 'error', limit: 1 })
    expect(first.items).toEqual([entry(3, 'error')])
    expect(first.nextCursor).toBe('3')
    // Windows advance positionally, so a window without matches yields an
    // empty page — but no entry is ever lost or repeated.
    const second = await service.list({ level: 'error', limit: 1, cursor: first.nextCursor ?? '' })
    expect(second.items).toEqual([])
    expect(second.nextCursor).toBe('2')
    const third = await service.list({ level: 'error', limit: 1, cursor: second.nextCursor ?? '' })
    expect(third.items).toEqual([entry(1, 'error')])
    expect(third.nextCursor).toBe('1')
    const fourth = await service.list({ level: 'error', limit: 1, cursor: third.nextCursor ?? '' })
    expect(fourth.items).toEqual([])
    expect(fourth.nextCursor).toBeNull()
  })

  it('restarts from the newest entry on an undecodable cursor', async () => {
    const entries = [entry(0, 'info'), entry(1, 'warn'), entry(2, 'error')]
    const service = new LogService({ source: memorySource(entries) })
    const page = await service.list({ limit: 2, cursor: 'junk' })
    expect(page.items).toEqual([entry(2, 'error'), entry(1, 'warn')])
    expect(page.nextCursor).toBe('1')
  })

  it('clamps limit to 1–200 and defaults to 50 (S-15 R5)', async () => {
    const many = Array.from({ length: 250 }, (_, i) => entry(i, 'info'))
    const service = new LogService({ source: memorySource(many) })
    expect((await service.list()).items).toHaveLength(DEFAULT_LOG_LIMIT)
    expect((await service.list({ limit: 0 })).items).toHaveLength(1)
    expect((await service.list({ limit: 5000 })).items).toHaveLength(200)
    expect((await service.list({ limit: Number.NaN })).items).toHaveLength(DEFAULT_LOG_LIMIT)
  })
})
