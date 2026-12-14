import { LogLevels, type LogEntry, type LogLevel } from '@infinia/v2-protocol'

/**
 * Log listing (spec S-14 rules R21, R23–R26): newest-first pages over the
 * current log file through the injected {@link LogSource} port — the core
 * does no file I/O, the adapters provide the JSONL-file implementation.
 *
 * Cursor contract, shared verbatim with the adapter (R23 "cursor 不透明，
 * 实现可用文件偏移或行号"): a cursor is a base-10 string holding a
 * valid-entry index — how many file entries, counted from the file head,
 * earlier pages have already consumed. Because the file is append-only,
 * consumed indexes stay stable while new entries are written. Windows
 * advance positionally, so a page whose window holds no entry matching the
 * level filter is empty but still makes progress; `nextCursor: null` means
 * the file head is reached (R23).
 */

/** Default page size (S-15 R5). */
export const DEFAULT_LOG_LIMIT = 50
/** Page-size cap (S-15 R5); values outside 1–200 clamp to the bounds. */
export const MAX_LOG_LIMIT = 200

/** Error codes raised by the log domain (S-15 error table). */
export type LogErrorCode = 'INVALID_QUERY'

/** Error with a stable machine-readable `code` and offending `path`. */
export class LogError extends Error {
  readonly code: LogErrorCode
  readonly path: string | undefined

  constructor(code: LogErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'LogError'
    this.code = code
    this.path = path
  }
}

/** One source page: entries oldest-first plus the following cursor. */
export interface LogSourcePage {
  entries: LogEntry[]
  nextCursor: string | null
}

/**
 * The log source port (S-14 R21/R23). The core reads entries; the adapter
 * owns `<dataDir>/logs/infinia.jsonl`. Historical rotated generations are
 * never exposed through this port (R22).
 */
export interface LogSource {
  /**
   * Every valid entry of the current file, oldest first. Corrupt lines
   * (illegal JSON or wrong shape) are skipped, not reported (R26).
   */
  readAll(): Promise<LogEntry[]>
  /**
   * The positional window strictly before `cursor`: up to `limit` valid
   * entries with index below the cursor's, oldest first, plus the cursor
   * of the following page — `null` once the file head is reached. An
   * undecodable cursor reads as "no cursor", i.e. the caller restarts from
   * the newest entry.
   */
  readAfter(cursor: string, limit: number): Promise<LogSourcePage>
  /**
   * Retention (specs/settings R41, 数据设置接线卡): removes every entry whose
   * `ts` is older than the ISO cutoff, across the current file and the
   * rotated `.1` generation, rewriting both files. Returns the removed count.
   */
  pruneBefore(cutoffIso: string): Promise<number>
}

export interface LogListQuery {
  /** `level=X` keeps entries with severity ≥ X (R24 roll-up); absent = all. */
  level?: LogLevel | undefined
  /** Opaque cursor from a previous page's `nextCursor`. */
  cursor?: string | undefined
  /** Page size; default 50, clamped to 1–200 (S-15 R5). */
  limit?: number | undefined
}

/** One listing page (S-15 R3): newest first, opaque cursor, `null` = head. */
export interface LogPage {
  items: LogEntry[]
  nextCursor: string | null
}

/** Severity ranks backing the R24 roll-up (`debug < info < warn < error`). */
const LEVEL_RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LOG_LIMIT
  return Math.min(MAX_LOG_LIMIT, Math.max(1, Math.floor(limit)))
}

/** Base-10 valid-entry index, or `null` when the cursor is undecodable. */
function parseCursor(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : null
}

/**
 * The R24 filter. Unknown level values raise `INVALID_QUERY` — the HTTP
 * layer maps them to 400 with `details.path: 'level'` (E25).
 */
function levelFilter(level: LogLevel | undefined): (entry: LogEntry) => boolean {
  if (level === undefined) return () => true
  if (!LogLevels.includes(level)) {
    throw new LogError('INVALID_QUERY', `unknown log level '${String(level)}'`, 'level')
  }
  const minimum = LEVEL_RANK[level]
  return (entry) => LEVEL_RANK[entry.level] >= minimum
}

export class LogService {
  private readonly source: LogSource

  constructor(options: { source: LogSource }) {
    this.source = options.source
  }

  /**
   * Newest-first page (R23): the first page serves the newest `limit`
   * entries; each following page continues strictly towards the file head.
   * The level filter (R24) applies within the positional window, so the
   * cursor never depends on the filter and entries are never lost or
   * repeated across pages.
   */
  async list(query: LogListQuery = {}): Promise<LogPage> {
    const limit = clampLimit(query.limit)
    const keep = levelFilter(query.level)
    const cursor = query.cursor === undefined || query.cursor === '' ? null : parseCursor(query.cursor)
    if (cursor === null) {
      const entries = await this.source.readAll()
      const start = Math.max(0, entries.length - limit)
      const items = entries.slice(start).reverse().filter(keep)
      return {
        items,
        ...(entries.length > limit ? { nextCursor: String(start) } : { nextCursor: null }),
      }
    }
    const page = await this.source.readAfter(String(cursor), limit)
    const items = [...page.entries].reverse().filter(keep)
    return { items, nextCursor: page.nextCursor }
  }
}
