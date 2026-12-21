/**
 * The `archive_query` filter (specs/mail R29, card 归档): pure filter, order
 * and paging over stored archive metadata. Sender and subject match as
 * case-insensitive literal substrings — `%`, `_` and friends carry no
 * wildcard meaning here (E21); folder and account match exactly; the date
 * bounds apply to `sentAt`; the order is
 * `COALESCE(sentAt, receivedAt, archivedAt) DESC, id DESC`. The record shape
 * is structural so the server's stored records conform without a mapping.
 */

/** What one stored archived message must expose for the filter (R27/R29). */
export interface ArchiveQueryRecord {
  id: number
  accountId: number
  folder: string
  subject: string | null
  from: string | null
  /** Epoch milliseconds; `null` when the message carried none. */
  sentAt: number | null
  receivedAt: number | null
  /** Epoch milliseconds. */
  archivedAt: number
}

/** The query arguments of `archive_query` (R29), pre-epoch-ms conversion. */
export interface ArchiveQueryFilter {
  sender?: string | undefined
  subject?: string | undefined
  accountId?: number | undefined
  folder?: string | undefined
  start?: number | undefined
  end?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** R29: `limit` defaults here and never leaves 1–100. */
export const ARCHIVE_QUERY_DEFAULT_LIMIT = 50
export const ARCHIVE_QUERY_MAX_LIMIT = 100

/** Case-insensitive literal substring (E21): no wildcard meaning anywhere. */
function containsLiteral(haystack: string | null, needle: string): boolean {
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase())
}

/** The R29 sort key: the first of sentAt, receivedAt, archivedAt that exists. */
function sortKeyOf(record: ArchiveQueryRecord): number {
  return record.sentAt ?? record.receivedAt ?? record.archivedAt
}

/**
 * Filters, orders and pages the records (R29). An empty `folder` (after
 * trimming) means no folder filter; date bounds exclude the messages that
 * carry no `sentAt`, like the old SQL `sent_at >= ? AND sent_at <= ?` did.
 */
export function queryArchive<T extends ArchiveQueryRecord>(
  records: readonly T[],
  filter: ArchiveQueryFilter,
): T[] {
  const folder = filter.folder === undefined ? '' : filter.folder.trim()
  const matched = records.filter((record) => {
    if (filter.accountId !== undefined && record.accountId !== filter.accountId) return false
    if (folder !== '' && record.folder !== folder) return false
    if (filter.sender !== undefined && !containsLiteral(record.from, filter.sender)) return false
    if (filter.subject !== undefined && !containsLiteral(record.subject, filter.subject)) return false
    if (filter.start !== undefined && (record.sentAt === null || record.sentAt < filter.start)) return false
    if (filter.end !== undefined && (record.sentAt === null || record.sentAt > filter.end)) return false
    return true
  })
  matched.sort((a, b) => {
    const keyA = sortKeyOf(a)
    const keyB = sortKeyOf(b)
    if (keyA !== keyB) return keyA < keyB ? 1 : -1
    return b.id - a.id
  })
  const limit = Math.min(
    ARCHIVE_QUERY_MAX_LIMIT,
    Math.max(1, Math.trunc(filter.limit ?? ARCHIVE_QUERY_DEFAULT_LIMIT)),
  )
  const offset = Math.max(0, Math.trunc(filter.offset ?? 0))
  return matched.slice(offset, offset + limit)
}
