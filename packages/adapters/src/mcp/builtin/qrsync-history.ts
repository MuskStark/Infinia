/**
 * The transfer history of the built-in `qrsync` server (specs/qrsync R10):
 * one row per completed send or receive, persisted through the host's
 * `StorePort` under `qrsync.history.<id>`, listed newest first. Written only
 * by `end {played: true}` (SEND) and a successful `save_commit` (RECEIVE) —
 * never directly by the model or the App (R6).
 */

import type { StorePort } from '@infinia/v2-protocol'

export const HISTORY_KEY_PREFIX = 'qrsync.history.'
const FILE_NAME_MAX_CHARS = 500

/** One completed transfer (specs/qrsync R10). */
export interface QrsyncHistoryRow {
  readonly id: string
  readonly direction: 'send' | 'receive'
  readonly fileName: string
  readonly size: number
  readonly chunks: number
  readonly sha256: string
  readonly source?: 'screen' | 'images'
  readonly durationMs?: number
  readonly createdAt: string
}

export interface QrsyncHistoryInput {
  readonly direction: 'send' | 'receive'
  readonly fileName: string
  readonly size: number
  readonly chunks: number
  readonly sha256: string
  readonly source?: 'screen' | 'images'
  readonly durationMs?: number
}

/** Truncate to 500 UTF-16 code units without splitting a surrogate pair (R10). */
export function truncateFileName(fileName: string): string {
  if (fileName.length <= FILE_NAME_MAX_CHARS) return fileName
  let cut = FILE_NAME_MAX_CHARS
  const code = fileName.charCodeAt(cut - 1)
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1
  return fileName.slice(0, cut)
}

/** The id generators receive a host-injected source; this default is the composition root's. */
export type HistoryIdSource = () => string

/** The history store over `StorePort` keys `qrsync.history.<id>`. */
export class QrsyncHistory {
  constructor(
    private readonly store: StorePort,
    private readonly newId: HistoryIdSource,
    private readonly now: () => number,
  ) {}

  /** Insert one row; the id is generated here (R10 keeps the row shape). */
  async record(input: QrsyncHistoryInput): Promise<QrsyncHistoryRow> {
    const id = this.newId()
    const row: QrsyncHistoryRow = {
      id,
      direction: input.direction,
      fileName: truncateFileName(input.fileName),
      size: input.size,
      chunks: input.chunks,
      sha256: input.sha256.toLowerCase(),
      ...(input.source === undefined ? {} : { source: input.source }),
      ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
      createdAt: new Date(this.now()).toISOString(),
    }
    await this.store.set(`${HISTORY_KEY_PREFIX}${id}`, row as unknown as import('@infinia/v2-protocol').JsonValue)
    return row
  }

  /** Newest first (R10): `createdAt` descending, id descending as the tiebreak. */
  async list(limit: number, offset: number): Promise<{ items: QrsyncHistoryRow[]; total: number }> {
    const keys = await this.store.list(HISTORY_KEY_PREFIX)
    const rows: Array<QrsyncHistoryRow & { key: string }> = []
    for (const key of keys) {
      const row = toRow(await this.store.get(key))
      if (row !== null) rows.push({ ...row, key })
    }
    rows.sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
      return a.id < b.id ? 1 : -1
    })
    return {
      items: rows.slice(offset, offset + limit).map(({ key, ...row }) => {
        void key
        return row
      }),
      total: rows.length,
    }
  }

  /** Delete one row; false when the id is unknown (HISTORY_NOT_FOUND). */
  async delete(id: string): Promise<boolean> {
    return this.store.delete(`${HISTORY_KEY_PREFIX}${id}`)
  }
}

/** The stored JSON value as a history row, or `null` when it is not one. */
function toRow(value: unknown): QrsyncHistoryRow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const candidate = value as Partial<QrsyncHistoryRow>
  if (
    typeof candidate.id !== 'string' ||
    (candidate.direction !== 'send' && candidate.direction !== 'receive') ||
    typeof candidate.fileName !== 'string' ||
    typeof candidate.size !== 'number' ||
    typeof candidate.chunks !== 'number' ||
    typeof candidate.sha256 !== 'string' ||
    typeof candidate.createdAt !== 'string'
  ) {
    return null
  }
  return {
    id: candidate.id,
    direction: candidate.direction,
    fileName: candidate.fileName,
    size: candidate.size,
    chunks: candidate.chunks,
    sha256: candidate.sha256,
    ...(candidate.source === undefined ? {} : { source: candidate.source }),
    ...(candidate.durationMs === undefined ? {} : { durationMs: candidate.durationMs }),
    createdAt: candidate.createdAt,
  }
}
