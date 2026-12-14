/// <reference types="node" />

import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { LogEntrySchema, type LogEntry } from '@infinia/v2-protocol'
import type { LogSource, LogSourcePage } from '@infinia/v2-agent'

import { LOG_FILE_NAME, LOG_ROTATED_NAME } from './logger.js'

/**
 * `LogSource` over the current JSONL log file (spec S-14 R21/R23/R26): the
 * implementation of the agent-core port for `GET /api/v1/logs`. Valid-entry
 * indexes count from the file head, so appended lines never shift earlier
 * cursors; lines that are not valid JSON or not a `LogEntry` are skipped on
 * read (R26/E31). Rotated `.1` generations stay off HTTP (R22) — the
 * desktop opens the folder via `Platform.revealInFolder` instead (F4.11).
 * The retention write (`pruneBefore`, specs/settings R41) is safe against the
 * per-append file handle: the logger opens/closes on every record.
 */

export interface FileLogSourceOptions {
  /** Directory holding `infinia.jsonl` (typically `<dataDir>/logs`). */
  logsDir: string
}

/** All valid entries of one JSONL file, oldest first; unreadable = empty. */
function readValidEntriesOf(path: string): LogEntry[] {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const entries: LogEntry[] = []
  for (const line of raw.split('\n')) {
    if (line === '') continue
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(line)
    } catch {
      continue // corrupt line: skip, never fail the read (R26)
    }
    const parsed = LogEntrySchema.safeParse(parsedJson)
    if (parsed.success) entries.push(parsed.data)
  }
  return entries
}

/** All valid entries of the current file, oldest first; unreadable = empty. */
function readValidEntries(logsDir: string): LogEntry[] {
  return readValidEntriesOf(join(logsDir, LOG_FILE_NAME))
}

export function createFileLogSource(options: FileLogSourceOptions): LogSource {
  const { logsDir } = options
  return {
    async readAll(): Promise<LogEntry[]> {
      return readValidEntries(logsDir)
    },

    async readAfter(cursor: string, limit: number): Promise<LogSourcePage> {
      const entries = readValidEntries(logsDir)
      const parsed = Number(cursor)
      const end =
        Number.isSafeInteger(parsed) && parsed >= 0 ? Math.min(parsed, entries.length) : entries.length
      const start = Math.max(0, end - limit)
      return {
        entries: entries.slice(start, end),
        nextCursor: start > 0 ? String(start) : null,
      }
    },

    // Retention (specs/settings R41): both generations are rewritten with the
    // entries at/after the cutoff; a `.1` left empty is deleted, a current
    // file left empty stays (the next append recreates the line).
    async pruneBefore(cutoffIso: string): Promise<number> {
      const rotatedPath = join(logsDir, LOG_ROTATED_NAME)
      const currentPath = join(logsDir, LOG_FILE_NAME)
      const rotated = readValidEntriesOf(rotatedPath)
      const current = readValidEntriesOf(currentPath)
      const keptRotated = rotated.filter((entry) => entry.ts >= cutoffIso)
      const keptCurrent = current.filter((entry) => entry.ts >= cutoffIso)
      const removed = rotated.length - keptRotated.length + (current.length - keptCurrent.length)
      if (removed === 0) return 0
      if (keptRotated.length === 0) {
        try {
          unlinkSync(rotatedPath)
        } catch {
          // already gone — nothing to keep
        }
      } else {
        writeFileSync(rotatedPath, keptRotated.map((entry) => JSON.stringify(entry)).join('\n') + '\n', 'utf8')
      }
      writeFileSync(currentPath, keptCurrent.map((entry) => JSON.stringify(entry)).join('\n') + (keptCurrent.length === 0 ? '' : '\n'), 'utf8')
      return removed
    },
  }
}
