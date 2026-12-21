import { randomUUID } from 'node:crypto'

import { archiveRelativePath, isStartAfterEnd } from '@infinia/v2-agent'
import type { CollectedMessage, CollectRange, FsPort, MailServerConfig } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import type { EmailJobRun } from './email-jobs.js'
import { MAIL_ARCHIVE_KEY } from './email-store.js'
import type { ArchiveRecord } from './email-types.js'

/**
 * One archive job's collect run (specs/mail R25/R26, card 归档): the sink the
 * background job hands to `MailPort.collect`. It dedupes on
 * `(accountId, folder, uid)` against `mail.archive`, writes the raw bytes
 * through the `FsPort` to a temporary `<name>.tmp-<uuid>` and renames it to
 * the final `.eml` (R26), inserts the `ArchiveRecord` (id = max + 1) and
 * counts `newArchived` / `skippedDuplicates` / `failures`. A per-message
 * failure is logged and counted while the run continues; a metadata-write
 * failure deletes the already-written `.eml` (E17). Each processed message
 * appends one progress line `<done>/<total> new=<n> skipped=<n> failed=<n>`
 * — `done` counts messages, `total` stays `?` because `MailPort.collect`
 * streams messages without ever reporting a folder total.
 */

/** Everything the run needs, resolved once per `archive_start` call. */
export interface ArchiveRunPlan {
  config: MailServerConfig
  folder: string
  range: CollectRange
  /** The FsPort root the output directory addressed. */
  root: string
  /** The output directory as a `/`-separated path under `root` (`''` = root). */
  directory: string
  accountId: number
  accountEmail: string
}

interface ArchiveCounters {
  done: number
  newArchived: number
  skippedDuplicates: number
  failures: number
}

/**
 * `<done>/<total> new=<n> skipped=<n> failed=<n>` (R28). Chosen spelling:
 * `done` is the processed-message count, `total` is the literal `?` — the
 * `MailPort.collect` contract streams messages without announcing a total,
 * so the line stays parseable by
 * `(\d+|\?)/(\d+|\?)\s+new=(\d+)\s+skipped=(\d+)\s+failed=(\d+)`.
 */
function progressLine(counters: ArchiveCounters): string {
  return `${counters.done}/? new=${counters.newArchived} skipped=${counters.skippedDuplicates} failed=${counters.failures}`
}

function sameMessage(record: ArchiveRecord, plan: ArchiveRunPlan, uid: string): boolean {
  return record.accountId === plan.accountId && record.folder === plan.folder && record.uid === uid
}

/** The absolute spelling of a stored `.eml` (R26 paths are absolute). */
function absolutePath(root: string, relative: string): string {
  const trimmed = root.endsWith('/') ? root.slice(0, -1) : root
  return `${trimmed}/${relative}`
}

async function bestEffortRemove(fs: FsPort, root: string, path: string): Promise<void> {
  try {
    await fs.remove(root, path)
  } catch {
    // best effort: the failure surfaces through the counters instead
  }
}

/**
 * Inserts the record (id = max + 1) unless a concurrent collect archived the
 * same message meanwhile; answers whether the insert happened.
 */
async function insertRecord(
  ctx: EmailServiceContext,
  plan: ArchiveRunPlan,
  message: CollectedMessage,
  emlPath: string,
): Promise<boolean> {
  let inserted = false
  await ctx.store.update<ArchiveRecord[]>(MAIL_ARCHIVE_KEY, [], (records) => {
    if (records.some((record) => sameMessage(record, plan, message.uid))) return records
    inserted = true
    const record: ArchiveRecord = {
      id: records.reduce((max, current) => Math.max(max, current.id), 0) + 1,
      accountId: plan.accountId,
      accountEmail: plan.accountEmail,
      folder: plan.folder,
      uid: message.uid,
      subject: message.meta.subject,
      from: message.meta.from,
      recipients: message.meta.recipients,
      sentAt: message.meta.sentAt,
      receivedAt: message.meta.receivedAt,
      hasAttachment: message.meta.hasAttachment,
      bodyPreview: message.meta.bodyPreview,
      emlPath,
      archivedAt: ctx.clock.now(),
    }
    return [...records, record]
  })
  return inserted
}

/** Dedupe → temp write → atomic rename → metadata insert, per R26/E17. */
async function archiveOne(
  ctx: EmailServiceContext,
  plan: ArchiveRunPlan,
  message: CollectedMessage,
): Promise<'new' | 'duplicate'> {
  const existing = await ctx.store.read<ArchiveRecord[]>(MAIL_ARCHIVE_KEY, [])
  if (existing.some((record) => sameMessage(record, plan, message.uid))) return 'duplicate'
  const relative = `${plan.directory === '' ? '' : `${plan.directory}/`}${archiveRelativePath(
    plan.accountId,
    plan.folder,
    message.meta.subject,
    message.uid,
  )}`
  const tempPath = `${relative}.tmp-${randomUUID()}`
  await ctx.fs.writeBytes(plan.root, tempPath, message.raw)
  let renamed = false
  try {
    await ctx.fs.rename(plan.root, tempPath, relative)
    renamed = true
    if (await insertRecord(ctx, plan, message, absolutePath(plan.root, relative))) return 'new'
    // A concurrent collect archived the same message first: no orphan file.
    await bestEffortRemove(ctx.fs, plan.root, relative)
    return 'duplicate'
  } catch (error) {
    await bestEffortRemove(ctx.fs, plan.root, renamed ? relative : tempPath)
    throw error
  }
}

/** The whole collect of one `archive_start` job: the function `start` runs. */
export async function runArchiveCollect(
  ctx: EmailServiceContext,
  plan: ArchiveRunPlan,
  job: EmailJobRun,
): Promise<void> {
  const counters: ArchiveCounters = { done: 0, newArchived: 0, skippedDuplicates: 0, failures: 0 }
  const sink = async (message: CollectedMessage): Promise<void> => {
    try {
      if ((await archiveOne(ctx, plan, message)) === 'new') counters.newArchived += 1
      else counters.skippedDuplicates += 1
    } catch (error) {
      counters.failures += 1
      job.log(`failed uid=${message.uid}: ${error instanceof Error ? error.message : String(error)}`)
    }
    counters.done += 1
    job.log(progressLine(counters))
  }
  await ctx.mail.collect(plan.config, plan.folder, plan.range, sink, job.signal)
  job.setResult({
    newArchived: counters.newArchived,
    skippedDuplicates: counters.skippedDuplicates,
    failures: counters.failures,
  })
}

/** The epoch milliseconds of an ISO argument (`undefined` passes through). */
export function epochMsOf(value: string | undefined, field: string): number | undefined {
  if (value === undefined) return undefined
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) {
    throw new EmailError('INVALID_ARGUMENTS', `${field} must be an ISO-8601 timestamp`, { path: field })
  }
  return ms
}

/** The R25 range check on the converted bounds. */
export function assertRangeOrder(start: number | undefined, end: number | undefined): void {
  if (isStartAfterEnd(start, end)) throw new EmailError('START_AFTER_END', 'start must not be after end')
}
