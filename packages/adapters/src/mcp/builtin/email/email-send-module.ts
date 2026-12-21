import { z } from 'zod'

import { planBatch } from '@infinia/v2-agent'

import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import { EMPTY_SENT_LOG, type SentLogDocument } from './email-documents.js'
import { MAIL_SENT_LOG_KEY } from './email-store.js'
import {
  BATCH_PREVIEW_ARGUMENTS,
  SEND_PREPARE_ARGUMENTS,
  assertMessagesValid,
  planSend,
  prepareTemplate,
  readPlanContacts,
  readPlanTags,
  resolveAttachments,
  resolveBatchInput,
  type BatchPreviewArguments,
  type SendPrepareArguments,
} from './email-send-planning.js'
import {
  claimForConfirmation,
  countsFromLogs,
  finishTask,
  pendingTaskOf,
  persistPendingTask,
  readAccount,
  readTask,
  rejectTask,
  smtpConfigOf,
  startDelivery,
  taskWithLazyExpiry,
  waitForDelivery,
} from './email-send-delivery.js'
import { confirmationSummary } from './email-send-summary.js'
import {
  parseArguments,
  uiMeta,
  type EmailToolDefinition,
  type EmailToolInputSchema,
  type EmailToolModule,
} from './email-tools.js'
import type { SendStatus, SendTaskRecord } from './email-types.js'

/**
 * The send tools of the built-in `email` server (specs/mail R18–R22, R30):
 * `batch_preview` (read) computes the plan, `send_prepare` (write) persists
 * the PENDING confirmation and answers its summary — never the bodies —,
 * `send_confirm` (write, destructive) claims the task and delivers, waiting
 * at most 15 s, `send_reject` discards, `send_status` reports. Every tool is
 * model-visible (R30); SMTP is only touched inside `send_confirm`'s delivery.
 */

const CONFIRMATION_ID_SCHEMA: EmailToolInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { confirmationId: { type: 'string', description: 'The confirmation id send_prepare answered' } },
  required: ['confirmationId'],
}

const CONFIRMATION_ARGUMENTS = z.strictObject({ confirmationId: z.string() })
type ConfirmationArguments = z.output<typeof CONFIRMATION_ARGUMENTS>

const BATCH_PREVIEW_DEFINITION: EmailToolDefinition<BatchPreviewArguments> = {
  name: 'batch_preview',
  description:
    'Compute the attachment-tag batch plan without storing anything (specs/mail R19). ' +
    'Files under inputDirectory group by the tag between the last "_" before the extension and the extension ' +
    '(report_East.pdf -> East); each tag sends to contacts carrying that tag and any sending group tag; ' +
    'cc likewise over the cc group tags minus the to set; tags without primary recipients are skipped; ' +
    'files without a parsable tag are ignored. ' +
    'Answers {messages:[{attachmentTag,to,cc,tagAttachments,commonAttachments}],ignoredFiles,skippedTags,messageCount}. ' +
    'Errors: BATCH_DIR_MISSING, ATTACHMENT_MISSING, PATH_OUTSIDE_ROOT.',
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      inputDirectory: {
        type: 'string',
        description: 'Directory holding the tagged attachment files (absolute, or workspace-relative)',
      },
      recipientGroupTagIds: {
        type: 'array',
        items: { type: 'number' },
        description: 'Contact tag ids whose members are the primary recipients',
      },
      ccGroupTagIds: { type: 'array', items: { type: 'number' }, description: 'Contact tag ids for the cc line' },
      commonAttachments: {
        type: 'array',
        items: { type: 'string' },
        description: 'Files attached to every message (absolute, or workspace-relative)',
      },
    },
    required: ['inputDirectory', 'recipientGroupTagIds'],
  },
  arguments: BATCH_PREVIEW_ARGUMENTS,
  meta: uiMeta(),
}

const SEND_PREPARE_DEFINITION: EmailToolDefinition<SendPrepareArguments> = {
  name: 'send_prepare',
  description:
    'Validate, plan and stage an email for confirmation — nothing is sent (specs/mail R18–R20). ' +
    'Modes: single (direct to/cc/bcc, or one private message per member of recipientTagIds), ' +
    'batch (by attachment tag over inputDirectory). ' +
    'Answers {confirmationId,expiresAt,confirmationRequired:true,messageCount,summary:[{group,label,value}]} — ' +
    'a human must confirm before delivery; use send_confirm after approval. ' +
    'Errors: SUBJECT_REQUIRED, HEADER_LINE_BREAK, RECIPIENTS_REQUIRED, MESSAGE_BODY_REQUIRED, ' +
    'ATTACHMENT_MISSING, BATCH_DIR_MISSING, ACCOUNT_NOT_FOUND.',
  annotations: {},
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      mode: { type: 'string', enum: ['single', 'tags', 'batch'] },
      accountId: { type: 'number', description: 'The sending account id' },
      subject: { type: 'string' },
      text: { type: 'string', description: 'Plain-text body; derived from html when empty' },
      html: { type: 'string', description: 'HTML body; sanitized server-side' },
      to: { type: 'array', items: { type: 'string' }, description: 'Direct primary recipients (single mode)' },
      cc: { type: 'array', items: { type: 'string' } },
      bcc: { type: 'array', items: { type: 'string' } },
      attachments: {
        type: 'array',
        items: { type: 'string' },
        description: 'Files to attach (absolute, or workspace-relative)',
      },
      recipientTagIds: {
        type: 'array',
        items: { type: 'number' },
        description: 'Contact tags: one message per member (single mode)',
      },
      inputDirectory: { type: 'string', description: 'Directory with the tagged attachments (batch mode)' },
      recipientGroupTagIds: { type: 'array', items: { type: 'number' }, description: 'Sending group tags (batch mode)' },
      ccGroupTagIds: { type: 'array', items: { type: 'number' }, description: 'CC group tags (batch mode)' },
      commonAttachments: {
        type: 'array',
        items: { type: 'string' },
        description: 'Files attached to every message (batch mode)',
      },
    },
    required: ['mode', 'accountId', 'subject'],
  },
  arguments: SEND_PREPARE_ARGUMENTS,
  meta: uiMeta(),
}

const SEND_CONFIRM_DEFINITION: EmailToolDefinition<ConfirmationArguments> = {
  name: 'send_confirm',
  description:
    'Confirm and send a staged confirmation (specs/mail R21–R22). Claims PENDING -> SENDING exactly once; ' +
    'concurrent or repeated confirms only report. Delivers sequentially and answers the terminal status ' +
    '(succeeded/failed/failedRecipients from the send log); when delivery runs past 15 s the answer is ' +
    'status SENDING and send_status reports progress. ' +
    'Errors: CONFIRMATION_NOT_FOUND, ACCOUNT_NOT_FOUND, SECRET_LOCKED.',
  annotations: { destructiveHint: true },
  inputSchema: CONFIRMATION_ID_SCHEMA,
  arguments: CONFIRMATION_ARGUMENTS,
  meta: uiMeta(),
}

const SEND_REJECT_DEFINITION: EmailToolDefinition<ConfirmationArguments> = {
  name: 'send_reject',
  description:
    'Reject a staged confirmation (specs/mail R21): PENDING -> REJECTED, nothing is sent. ' +
    'A non-pending confirmation is untouched; its current status is reported. ' +
    'Errors: CONFIRMATION_NOT_FOUND.',
  annotations: {},
  inputSchema: CONFIRMATION_ID_SCHEMA,
  arguments: CONFIRMATION_ARGUMENTS,
  meta: uiMeta(),
}

const SEND_STATUS_DEFINITION: EmailToolDefinition<ConfirmationArguments> = {
  name: 'send_status',
  description:
    'Report the status of a confirmation (specs/mail R21–R22, R24): status, sentCount, totalCount — ' +
    'metadata and recipients only, never message bodies. A pending confirmation past its 30-minute expiry ' +
    'answers EXPIRED. Terminal states carry succeeded/failed/failedRecipients from the send log. ' +
    'Errors: CONFIRMATION_NOT_FOUND.',
  annotations: { readOnlyHint: true },
  inputSchema: CONFIRMATION_ID_SCHEMA,
  arguments: CONFIRMATION_ARGUMENTS,
  meta: uiMeta(),
}

/** The status answer shape of send_confirm / send_reject / send_status (接口). */
interface SendAnswer {
  confirmationId: string
  status: SendStatus
  sentCount: number
  totalCount: number
  succeeded?: number
  failed?: number
  failedRecipients?: string[]
}

const TERMINAL_STATUSES: ReadonlySet<SendStatus> = new Set(['COMPLETED', 'PARTIAL_FAILED', 'FAILED'])

/** The answer for a task: counts rebuilt from the log once terminal (R22). */
async function answerForTask(ctx: EmailServiceContext, task: SendTaskRecord): Promise<SendAnswer> {
  const base: SendAnswer = {
    confirmationId: task.confirmationId,
    status: task.status,
    sentCount: task.sentCount,
    totalCount: task.totalCount,
  }
  if (!TERMINAL_STATUSES.has(task.status)) return base
  const logs = await ctx.store.read<SentLogDocument>(MAIL_SENT_LOG_KEY, EMPTY_SENT_LOG)
  const counts = countsFromLogs(logs, task.confirmationId, task.totalCount)
  return { ...base, succeeded: counts.succeeded, failed: counts.failed, failedRecipients: counts.failedRecipients }
}

/** `batch_preview` (R19): computes the plan, stores nothing. */
async function batchPreview(
  ctx: EmailServiceContext,
  sessionId: string | null,
  args: BatchPreviewArguments,
): Promise<Record<string, unknown>> {
  const batchInput = await resolveBatchInput(ctx, sessionId, args.inputDirectory)
  const common = await resolveAttachments(ctx, sessionId, args.commonAttachments ?? [])
  const plan = planBatch({
    contacts: await readPlanContacts(ctx),
    tags: await readPlanTags(ctx),
    files: batchInput.files,
    recipientGroupTagIds: args.recipientGroupTagIds,
    ccGroupTagIds: args.ccGroupTagIds ?? [],
    commonAttachments: common.map((attachment) => attachment.absolute),
  })
  return {
    messages: plan.messages,
    ignoredFiles: plan.ignoredFiles,
    skippedTags: plan.skippedTags,
    messageCount: plan.messages.length,
  }
}

/** `send_prepare` (R20): validates, plans, persists PENDING, answers the summary. */
async function sendPrepare(
  ctx: EmailServiceContext,
  sessionId: string | null,
  args: SendPrepareArguments,
): Promise<Record<string, unknown>> {
  const account = await readAccount(ctx, args.accountId)
  if (account === null) {
    throw new EmailError('ACCOUNT_NOT_FOUND', `unknown account: ${args.accountId}`)
  }
  const template = prepareTemplate(args)
  const attachments = (await resolveAttachments(ctx, sessionId, args.attachments ?? [])).map(
    (attachment) => attachment.absolute,
  )
  const commonAttachments = (await resolveAttachments(ctx, sessionId, args.commonAttachments ?? [])).map(
    (attachment) => attachment.absolute,
  )
  const prepared = await planSend(ctx, sessionId, args, template, attachments, commonAttachments)
  if (prepared.messages.length === 0) {
    throw new EmailError('RECIPIENTS_REQUIRED', 'at least one recipient is required')
  }
  assertMessagesValid(prepared.messages)
  const task = pendingTaskOf(ctx, {
    accountId: args.accountId,
    mode: prepared.mode,
    messages: prepared.messages,
  })
  await persistPendingTask(ctx, task)
  return {
    confirmationId: task.confirmationId,
    expiresAt: new Date(task.expiresAt).toISOString(),
    confirmationRequired: true,
    messageCount: task.totalCount,
    summary: confirmationSummary({
      accountId: args.accountId,
      mode: prepared.mode,
      messages: prepared.summary,
      ignoredFiles: prepared.ignoredFiles,
      skippedTags: prepared.skippedTags,
    }),
  }
}

/** `send_confirm` (R21–R22): claims, delivers in the background, waits 15 s. */
async function sendConfirm(
  ctx: EmailServiceContext,
  args: ConfirmationArguments,
  signal: AbortSignal,
): Promise<SendAnswer> {
  const { task, claimed } = await claimForConfirmation(ctx, args.confirmationId)
  if (!claimed) return await answerForTask(ctx, task)
  const account = await readAccount(ctx, task.accountId)
  if (account === null) {
    await finishTask(ctx, task.confirmationId)
    throw new EmailError('ACCOUNT_NOT_FOUND', `unknown account: ${task.accountId}`)
  }
  let password: string
  try {
    password = await ctx.secrets.open(account.passwordSealed)
  } catch {
    await finishTask(ctx, task.confirmationId)
    throw new EmailError('SECRET_LOCKED', 'account credentials are locked')
  }
  const delivery = startDelivery(
    ctx,
    task.confirmationId,
    smtpConfigOf(account, password),
    { name: account.displayName, address: account.email },
    signal,
  )
  const finished = await waitForDelivery(ctx, delivery)
  if (!finished) {
    // Past the confirm window: report SENDING while the loop keeps running.
    const current = await readTask(ctx, task.confirmationId)
    return await answerForTask(ctx, current ?? task)
  }
  const finalTask = await readTask(ctx, task.confirmationId)
  return await answerForTask(ctx, finalTask ?? task)
}

/** `send_reject` (R21): PENDING -> REJECTED, otherwise a status no-op. */
async function sendReject(ctx: EmailServiceContext, args: ConfirmationArguments): Promise<SendAnswer> {
  return await answerForTask(ctx, await rejectTask(ctx, args.confirmationId))
}

/** `send_status` (R21, R24): lazily expires, reports metadata only. */
async function sendStatus(ctx: EmailServiceContext, args: ConfirmationArguments): Promise<SendAnswer> {
  return await answerForTask(ctx, await taskWithLazyExpiry(ctx, args.confirmationId))
}

/** The send module: the five tools and their dispatcher. */
export function createEmailSendModule(): EmailToolModule {
  const tools = [
    BATCH_PREVIEW_DEFINITION,
    SEND_PREPARE_DEFINITION,
    SEND_CONFIRM_DEFINITION,
    SEND_REJECT_DEFINITION,
    SEND_STATUS_DEFINITION,
  ] as const
  return {
    tools,
    async handle(name, args, ctx, sessionId, signal) {
      switch (name) {
        case 'batch_preview':
          return await batchPreview(ctx, sessionId, parseArguments(BATCH_PREVIEW_DEFINITION, args))
        case 'send_prepare':
          return await sendPrepare(ctx, sessionId, parseArguments(SEND_PREPARE_DEFINITION, args))
        case 'send_confirm':
          return await sendConfirm(ctx, parseArguments(SEND_CONFIRM_DEFINITION, args), signal)
        case 'send_reject':
          return await sendReject(ctx, parseArguments(SEND_REJECT_DEFINITION, args))
        case 'send_status':
          return await sendStatus(ctx, parseArguments(SEND_STATUS_DEFINITION, args))
        default:
          throw new EmailError('INTERNAL_ERROR', `the send module does not own the tool: ${name}`)
      }
    },
  }
}
