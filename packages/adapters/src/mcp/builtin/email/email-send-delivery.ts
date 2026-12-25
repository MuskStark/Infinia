import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'

import type { ClockTimer, MailServerConfig, OutgoingMessage } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import {
  EMPTY_ACCOUNTS,
  EMPTY_SENDS,
  EMPTY_SENT_LOG,
  type AccountsDocument,
  type SendsDocument,
  type SentLogDocument,
} from './email-documents.js'
import { MAIL_ACCOUNTS_KEY, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY } from './email-store.js'
import type { SendStatus, SendTaskRecord, SentLogRecord } from './email-types.js'

/**
 * The confirmation lifecycle and delivery loop (specs/mail R20–R23, E1–E3,
 * E6, E7, E18): `send_prepare` persists a `PENDING` snapshot; `send_confirm`
 * atomically claims `PENDING → SENDING` through the serialised `MailStore`
 * update — a second concurrent confirm sees the changed status and only
 * reports — and delivers sequentially in the background while the call waits
 * at most 15 s. Every sent message appends a log row and advances
 * `sentCount`; the terminal state is rebuilt from the log. SENDING rows this
 * process is not delivering are dead leftovers, reclaimed to FAILED at host
 * start (R23).
 */

/** The prepare expiry (R20): 30 minutes. */
export const PREPARE_EXPIRY_MS = 30 * 60 * 1000
/** The confirm wait window (R22): under the host's call timeouts. */
export const CONFIRM_WAIT_MS = 15_000

/** Confirmation ids this process is currently delivering (the live lease). */
const liveSends = new Set<string>()

/** Reads one send task, or `null` for an unknown id. */
export async function readTask(ctx: EmailServiceContext, confirmationId: string): Promise<SendTaskRecord | null> {
  const sends = await ctx.store.read<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS)
  return sends.find((task) => task.confirmationId === confirmationId) ?? null
}

/** Reads one account, or `null` for an unknown id. */
export async function readAccount(ctx: EmailServiceContext, accountId: number) {
  const accounts = await ctx.store.read<AccountsDocument>(MAIL_ACCOUNTS_KEY, EMPTY_ACCOUNTS)
  return accounts.find((account) => account.id === accountId) ?? null
}

/**
 * Persists a `PENDING` confirmation (R20): a fresh UUID, 30-minute expiry,
 * `totalCount` = message count. SMTP is not touched.
 */
export async function persistPendingTask(ctx: EmailServiceContext, record: SendTaskRecord): Promise<void> {
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) => [...sends, record])
}

/** The stored `PENDING` confirmation of a fresh prepare (R20). */
export function pendingTaskOf(
  ctx: EmailServiceContext,
  input: { accountId: number; mode: SendTaskRecord['mode']; messages: SendTaskRecord['messages'] },
): SendTaskRecord {
  const now = ctx.clock.now()
  return {
    confirmationId: randomUUID(),
    accountId: input.accountId,
    mode: input.mode,
    status: 'PENDING',
    expiresAt: now + PREPARE_EXPIRY_MS,
    updatedAt: now,
    sentCount: 0,
    totalCount: input.messages.length,
    messages: input.messages,
    finishedAt: null,
  }
}

export interface ClaimResult {
  task: SendTaskRecord
  /** `true` when this call performed the `PENDING → SENDING` claim (R21). */
  claimed: boolean
}

/**
 * Claims a confirmation for `send_confirm` (R21): only `PENDING` and
 * unexpired claims; a `PENDING` past its expiry flips to `EXPIRED` on the
 * way; any other state passes through untouched. The serialised update makes
 * a concurrent second confirm observe `SENDING`.
 */
export async function claimForConfirmation(ctx: EmailServiceContext, confirmationId: string): Promise<ClaimResult> {
  let claimed = false
  let snapshot: SendTaskRecord | undefined
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) => {
    const index = sends.findIndex((task) => task.confirmationId === confirmationId)
    const current = sends[index]
    if (index < 0 || current === undefined) {
      throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
    }
    const now = ctx.clock.now()
    let next: SendTaskRecord
    if (current.status === 'PENDING' && current.expiresAt <= now) {
      next = { ...current, status: 'EXPIRED', updatedAt: now, finishedAt: now }
    } else if (current.status === 'PENDING') {
      next = { ...current, status: 'SENDING', updatedAt: now }
      claimed = true
    } else {
      next = current
    }
    snapshot = next
    return sends.map((task, position) => (position === index ? next : task))
  })
  if (snapshot === undefined) {
    throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
  }
  return { task: snapshot, claimed }
}

/** Applies `send_reject` (R21): `PENDING → REJECTED`; otherwise a no-op. */
export async function rejectTask(ctx: EmailServiceContext, confirmationId: string): Promise<SendTaskRecord> {
  let snapshot: SendTaskRecord | undefined
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) => {
    const index = sends.findIndex((task) => task.confirmationId === confirmationId)
    const current = sends[index]
    if (index < 0 || current === undefined) {
      throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
    }
    const now = ctx.clock.now()
    const next: SendTaskRecord =
      current.status === 'PENDING'
        ? { ...current, status: 'REJECTED', updatedAt: now, finishedAt: now }
        : current
    snapshot = next
    return sends.map((task, position) => (position === index ? next : task))
  })
  if (snapshot === undefined) {
    throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
  }
  return snapshot
}

/** Lazily expires a `PENDING` past its time on every status read (R21). */
export async function taskWithLazyExpiry(ctx: EmailServiceContext, confirmationId: string): Promise<SendTaskRecord> {
  let snapshot: SendTaskRecord | undefined
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) => {
    const index = sends.findIndex((task) => task.confirmationId === confirmationId)
    const current = sends[index]
    if (index < 0 || current === undefined) {
      throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
    }
    let next = current
    if (current.status === 'PENDING' && current.expiresAt <= ctx.clock.now()) {
      const now = ctx.clock.now()
      next = { ...current, status: 'EXPIRED', updatedAt: now, finishedAt: now }
    }
    snapshot = next
    return sends.map((task, position) => (position === index ? next : task))
  })
  if (snapshot === undefined) {
    throw new EmailError('CONFIRMATION_NOT_FOUND', `send confirmation not found: ${confirmationId}`)
  }
  return snapshot
}

/**
 * Reclaims every `SENDING` row this process is not delivering (R23, E18):
 * the host start's stale sweep for the single-process host — a live
 * multi-message batch is protected by the in-process live set.
 */
export async function reconcileStaleSends(ctx: EmailServiceContext): Promise<number> {
  let reclaimed = 0
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) => {
    const now = ctx.clock.now()
    return sends.map((task) => {
      if (task.status !== 'SENDING' || liveSends.has(task.confirmationId)) return task
      reclaimed += 1
      return { ...task, status: 'FAILED', updatedAt: now, finishedAt: now }
    })
  })
  return reclaimed
}

/** The per-attach bootstrap step (R23): the host-start stale sweep. */
export async function sendBootstrap(ctx: EmailServiceContext): Promise<void> {
  const reclaimed = await reconcileStaleSends(ctx)
  if (reclaimed > 0) ctx.logger.warn('reclaimed stale sending tasks at host start', { reclaimed })
}

/** The `MailServerConfig` the delivery hands the mail port, from the account. */
export function smtpConfigOf(
  account: { email: string; smtp: { host: string; port: number; security: MailServerConfig['security']; timeoutSeconds: number; skipCertVerify: boolean } },
  password: string,
): MailServerConfig {
  return {
    host: account.smtp.host,
    port: account.smtp.port,
    security: account.smtp.security,
    timeoutMs: account.smtp.timeoutSeconds * 1000,
    skipCertVerify: account.smtp.skipCertVerify,
    auth: { user: account.email, pass: password },
  }
}

/** Replaces every password occurrence in an error text (R2, digest §10.12). */
export function redactPassword(text: string, password: string): string {
  if (password === '') return text
  return text.split(password).join('<redacted>')
}

function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The port message of one planned email (specs/mail ports/mail.ts). */
function outgoingOf(
  from: { name: string; address: string },
  message: SendTaskRecord['messages'][number],
): OutgoingMessage {
  return {
    from,
    to: [...message.to],
    cc: [...message.cc],
    bcc: [...message.bcc],
    subject: message.subject,
    ...(message.text === '' ? {} : { text: message.text }),
    ...(message.html === '' ? {} : { html: message.html }),
    attachments: message.attachments.map((path) => ({ filename: basename(path), path })),
  }
}

async function appendLog(ctx: EmailServiceContext, record: Omit<SentLogRecord, 'id'>): Promise<void> {
  await ctx.store.update<SentLogDocument>(MAIL_SENT_LOG_KEY, EMPTY_SENT_LOG, (logs) => [
    ...logs,
    { ...record, id: logs.reduce((max, log) => Math.max(max, log.id), 0) + 1 },
  ])
}

async function advanceProgress(ctx: EmailServiceContext, confirmationId: string): Promise<void> {
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) =>
    sends.map((task) =>
      task.confirmationId === confirmationId && task.status === 'SENDING'
        ? { ...task, sentCount: task.sentCount + 1, updatedAt: ctx.clock.now() }
        : task,
    ),
  )
}

export interface TerminalCounts {
  status: SendStatus
  succeeded: number
  failed: number
  failedRecipients: string[]
}

/**
 * Rebuilds the terminal outcome from the sent log (R22, digest §10.38):
 * `succeeded` counts SUCCESS rows, `failed` counts the primary recipients of
 * FAILED rows, and an aborted loop's undelivered remainder keeps the task
 * from COMPLETED — the abort rule: the terminal state of what was delivered,
 * where anything never attempted counts as not delivered.
 */
export function countsFromLogs(
  logs: readonly SentLogRecord[],
  confirmationId: string,
  totalCount: number,
): TerminalCounts {
  const mine = logs.filter((log) => log.confirmationId === confirmationId)
  const succeeded = mine.filter((log) => log.status === 'SUCCESS').length
  const failedRows = mine.filter((log) => log.status === 'FAILED')
  const failedRecipients = failedRows.flatMap((log) => [...log.recipients.to])
  const undelivered = Math.max(0, totalCount - succeeded - failedRows.length)
  // A FAILED row with no primary recipient (cc/bcc only) is still a failure.
  const failed = Math.max(failedRecipients.length, failedRows.length)
  const status: SendStatus =
    failed === 0 && undelivered === 0 ? ('COMPLETED' as const) : succeeded === 0 ? ('FAILED' as const) : ('PARTIAL_FAILED' as const)
  return { status, succeeded, failed, failedRecipients }
}

async function readLogs(ctx: EmailServiceContext): Promise<SentLogDocument> {
  return ctx.store.read<SentLogDocument>(MAIL_SENT_LOG_KEY, EMPTY_SENT_LOG)
}

/** Finishes a SENDING task from its log (guarded to SENDING). */
export async function finishTask(ctx: EmailServiceContext, confirmationId: string): Promise<void> {
  const task = await readTask(ctx, confirmationId)
  if (task === null || task.status !== 'SENDING') return
  const counts = countsFromLogs(await readLogs(ctx), confirmationId, task.totalCount)
  const now = ctx.clock.now()
  await ctx.store.update<SendsDocument>(MAIL_SENDS_KEY, EMPTY_SENDS, (sends) =>
    sends.map((entry) =>
      entry.confirmationId === confirmationId && entry.status === 'SENDING'
        ? { ...entry, status: counts.status, updatedAt: now, finishedAt: now }
        : entry,
    ),
  )
}

/**
 * The sequential delivery loop (R22): per message one `mail.send`, then the
 * log row, then the progress write — the abort signal stops the loop before
 * the next message and the task finishes with what was delivered.
 */
async function runDelivery(
  ctx: EmailServiceContext,
  confirmationId: string,
  smtp: MailServerConfig,
  from: { name: string; address: string },
  signal: AbortSignal,
): Promise<void> {
  try {
    for (;;) {
      const task = await readTask(ctx, confirmationId)
      if (task === null || task.status !== 'SENDING') return
      const message = task.messages[task.sentCount]
      if (message === undefined || signal.aborted) {
        await finishTask(ctx, confirmationId)
        return
      }
      const now = ctx.clock.now()
      let record: Omit<SentLogRecord, 'id'>
      try {
        await ctx.mail.send(smtp, outgoingOf(from, message), signal)
        record = {
          confirmationId,
          accountEmail: smtp.auth.user,
          recipients: { to: [...message.to], cc: [...message.cc], bcc: [...message.bcc] },
          subject: message.subject,
          attachments: message.attachments.map((path) => basename(path)),
          status: 'SUCCESS',
          errorMessage: null,
          sentAt: now,
        }
      } catch (error) {
        record = {
          confirmationId,
          accountEmail: smtp.auth.user,
          recipients: { to: [...message.to], cc: [...message.cc], bcc: [...message.bcc] },
          subject: message.subject,
          attachments: message.attachments.map((path) => basename(path)),
          status: 'FAILED',
          errorMessage: redactPassword(errorTextOf(error), smtp.auth.pass),
          sentAt: now,
        }
      }
      await appendLog(ctx, record)
      await advanceProgress(ctx, confirmationId)
    }
  } catch (error) {
    // A crashed loop (store failure, port throw outside a message) finishes
    // with what the log says — best effort, never fatal to the process.
    ctx.logger.error('email delivery crashed', { confirmationId, error: errorTextOf(error) })
    try {
      await finishTask(ctx, confirmationId)
    } catch (finishError) {
      ctx.logger.error('email delivery finish failed', {
        confirmationId,
        error: errorTextOf(finishError),
      })
    }
  } finally {
    liveSends.delete(confirmationId)
  }
}

/**
 * Starts the background delivery of a claimed confirmation: registers the
 * live lease first so the stale sweep never touches an in-flight batch.
 */
export function startDelivery(
  ctx: EmailServiceContext,
  confirmationId: string,
  smtp: MailServerConfig,
  from: { name: string; address: string },
  signal: AbortSignal,
): Promise<void> {
  liveSends.add(confirmationId)
  return runDelivery(ctx, confirmationId, smtp, from, signal)
}

/**
 * Waits for the delivery to finish, at most the confirm window (R22): within
 * the window answers `true`; on timeout answers `false` and the loop keeps
 * running in the background.
 */
export async function waitForDelivery(
  ctx: EmailServiceContext,
  delivery: Promise<void>,
): Promise<boolean> {
  let timer: ClockTimer | undefined
  const timedOut = new Promise<boolean>((resolve) => {
    timer = ctx.clock.setTimeout(() => resolve(false), CONFIRM_WAIT_MS)
  })
  try {
    return await Promise.race([delivery.then(() => true), timedOut])
  } finally {
    if (timer !== undefined) ctx.clock.clearTimeout(timer)
  }
}
