import { join, basename } from 'node:path'

import { htmlToText, planBatch, planByTags, planSingle, sanitizeHtml, validateMessage } from '@infinia/v2-agent'
import type { BatchPlan, MessageValidationError, PlanContact, PlanTag } from '@infinia/v2-agent'
import { z } from 'zod'

import type { FileStat } from '@infinia/v2-protocol'

import { EmailError } from './email-errors.js'
import { rootFor, type EmailServiceContext } from './email-context.js'
import { EMPTY_CONTACTS, EMPTY_TAGS, type ContactsDocument, type TagsDocument } from './email-documents.js'
import { MAIL_CONTACTS_KEY, MAIL_TAGS_KEY } from './email-store.js'
import { summaryMessageOfPlanned, type SummaryMessage } from './email-send-summary.js'
import { mapPortError, ID, ID_LIST } from './email-tools.js'
import type { PlannedMessage, SendMode } from './email-types.js'

/**
 * Send planning over the ports (specs/mail R17–R19): the send module's
 * argument envelopes, the path resolution every attachment and the batch
 * directory go through, the loaded contacts/tags read, and the per-mode plan
 * assembly that turns engine output into stored `PlannedMessage`s. Pure
 * planning — nothing here persists or sends; SMTP is not touched.
 */

/** The strict envelope of `send_prepare` (specs/mail 接口, R18). */
export const SEND_PREPARE_ARGUMENTS = z.strictObject({
  mode: z.enum(['single', 'tags', 'batch']),
  accountId: ID,
  subject: z.string(),
  text: z.string().optional(),
  html: z.string().optional(),
  to: z.array(z.string()).optional(),
  cc: z.array(z.string()).optional(),
  bcc: z.array(z.string()).optional(),
  attachments: z.array(z.string()).optional(),
  recipientTagIds: ID_LIST.optional(),
  inputDirectory: z.string().optional(),
  recipientGroupTagIds: ID_LIST.optional(),
  ccGroupTagIds: ID_LIST.optional(),
  commonAttachments: z.array(z.string()).optional(),
})
export type SendPrepareArguments = z.output<typeof SEND_PREPARE_ARGUMENTS>

/** The strict envelope of `batch_preview` — the R19 planning parameters. */
export const BATCH_PREVIEW_ARGUMENTS = z.strictObject({
  inputDirectory: z.string(),
  recipientGroupTagIds: ID_LIST,
  ccGroupTagIds: ID_LIST.optional(),
  commonAttachments: z.array(z.string()).optional(),
})
export type BatchPreviewArguments = z.output<typeof BATCH_PREVIEW_ARGUMENTS>

/** One attachment resolved to its absolute path for the plan. */
export interface ResolvedAttachment {
  absolute: string
}

/** An absolute path for a `{root, path}` pair the way `rootFor` spelled it. */
function absoluteOf(root: string, path: string): string {
  return join(root, path)
}

/** Stats one path argument, mapping `FsPort` rejections onto the email codes. */
async function statArgument(
  ctx: EmailServiceContext,
  sessionId: string | null,
  path: string,
): Promise<{ root: string; path: string; stat: FileStat | null }> {
  const rooted = await rootFor(ctx, sessionId, path)
  let stat: FileStat | null
  try {
    stat = await ctx.fs.stat(rooted.root, rooted.path)
  } catch (error) {
    throw mapPortError(error) ?? error
  }
  return { root: rooted.root, path: rooted.path, stat }
}

/**
 * Resolves one attachment argument (R17, E5): it must be an existing regular
 * file or the error names the path. Answers the absolute path for the plan.
 */
export async function resolveAttachment(
  ctx: EmailServiceContext,
  sessionId: string | null,
  path: string,
): Promise<ResolvedAttachment> {
  const found = await statArgument(ctx, sessionId, path)
  if (found.stat === null || found.stat.kind !== 'file') {
    throw new EmailError('ATTACHMENT_MISSING', `Attachment does not exist: ${path}`)
  }
  return { absolute: absoluteOf(found.root, found.path) }
}

/** Resolves every attachment of a list (R17: every attachment must exist). */
export async function resolveAttachments(
  ctx: EmailServiceContext,
  sessionId: string | null,
  paths: readonly string[],
): Promise<ResolvedAttachment[]> {
  return Promise.all(paths.map((path) => resolveAttachment(ctx, sessionId, path)))
}

/** A batch directory resolved for planning: its absolute path and file names. */
export interface BatchInput {
  directory: string
  /** Regular-file names of the directory, sorted by name (R19). */
  files: string[]
}

/**
 * Resolves the batch input directory (R19): it must exist as a directory
 * (`BATCH_DIR_MISSING` names it otherwise) and its regular files list by
 * name.
 */
export async function resolveBatchInput(
  ctx: EmailServiceContext,
  sessionId: string | null,
  path: string,
): Promise<BatchInput> {
  const found = await statArgument(ctx, sessionId, path)
  if (found.stat === null || found.stat.kind !== 'directory') {
    throw new EmailError('BATCH_DIR_MISSING', `Batch input directory does not exist: ${path}`)
  }
  let entries: Awaited<ReturnType<typeof ctx.fs.listDir>>
  try {
    entries = await ctx.fs.listDir(found.root, found.path)
  } catch (error) {
    throw mapPortError(error) ?? error
  }
  const files = entries
    .filter((entry) => entry.kind === 'file')
    .map((entry) => entry.name)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
  return { directory: absoluteOf(found.root, found.path), files }
}

/** The loaded contacts as the planner's input. */
export async function readPlanContacts(ctx: EmailServiceContext): Promise<PlanContact[]> {
  const contacts = await ctx.store.read<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS)
  return contacts.map((contact) => ({ email: contact.email, tagIds: [...contact.tagIds] }))
}

/** The loaded tags as the planner's input. */
export async function readPlanTags(ctx: EmailServiceContext): Promise<PlanTag[]> {
  const tags = await ctx.store.read<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS)
  return tags.map((tag) => ({ id: tag.id, name: tag.name }))
}

/** The shared message template after sanitising (R17): text derived when empty. */
export interface PreparedTemplate {
  subject: string
  cc: string[]
  bcc: string[]
  text: string
  html: string
}

/** Sanitises the HTML again server-side and derives the plain text (R17). */
export function prepareTemplate(args: SendPrepareArguments): PreparedTemplate {
  const html = sanitizeHtml(args.html ?? '')
  const givenText = (args.text ?? '').trim()
  return {
    subject: args.subject,
    cc: [...(args.cc ?? [])],
    bcc: [...(args.bcc ?? [])],
    text: givenText === '' ? htmlToText(html) : args.text ?? '',
    html,
  }
}

/** A plan fully prepared for persistence: messages plus the batch extras. */
export interface PreparedBatch {
  mode: SendMode
  messages: PlannedMessage[]
  /** The confirmation-summary inputs, one per message (never the bodies). */
  summary: SummaryMessage[]
  ignoredFiles: string[]
  skippedTags: Array<{ attachmentTag: string; reason: string }>
}

/** Maps one engine validation failure onto the email error surface (R17). */
export function validationErrorOf(error: MessageValidationError): EmailError {
  switch (error.kind) {
    case 'SUBJECT_REQUIRED':
      return new EmailError('SUBJECT_REQUIRED', 'subject is required')
    case 'HEADER_LINE_BREAK':
      return new EmailError('HEADER_LINE_BREAK', `${error.field} contains a line break`)
    case 'RECIPIENTS_REQUIRED':
      return new EmailError('RECIPIENTS_REQUIRED', 'at least one recipient is required')
    case 'MESSAGE_BODY_REQUIRED':
      return new EmailError('MESSAGE_BODY_REQUIRED', 'a message body is required')
  }
}

/** Throws the first per-message validation failure (R17: before persisting). */
export function assertMessagesValid(messages: readonly PlannedMessage[]): void {
  for (const message of messages) {
    const error = validateMessage({
      subject: message.subject,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      text: message.text,
      html: message.html,
    })
    if (error !== null) throw validationErrorOf(error)
  }
}

/**
 * Plans the send per mode (R18): `single` with direct addresses or — when
 * `recipientTagIds` are present — one private message per tag member;
 * `batch` by attachment tags. Planning needs no SMTP access.
 */
export async function planSend(
  ctx: EmailServiceContext,
  sessionId: string | null,
  args: SendPrepareArguments,
  template: PreparedTemplate,
  attachments: readonly string[],
  commonAttachments: readonly string[],
): Promise<PreparedBatch> {
  if (args.mode === 'batch') {
    return planBatchSend(ctx, sessionId, args, template, attachments, commonAttachments)
  }
  const byTags = (args.recipientTagIds ?? []).length > 0
  const engineMessages = byTags
    ? planByTags({
        subject: template.subject,
        cc: template.cc,
        bcc: template.bcc,
        text: template.text,
        html: template.html,
        attachments,
        contacts: await readPlanContacts(ctx),
        recipientTagIds: args.recipientTagIds ?? [],
      })
    : planSingle({
        subject: template.subject,
        cc: template.cc,
        bcc: template.bcc,
        text: template.text,
        html: template.html,
        attachments,
        to: args.to ?? [],
      })
  return {
    mode: byTags ? 'tags' : 'single',
    messages: engineMessages.map((message) => ({ ...message, attachments: [...message.attachments] })),
    summary: engineMessages.map((message) => summaryMessageOfPlanned(message)),
    ignoredFiles: [],
    skippedTags: [],
  }
}

/** Plans the `batch` mode (R19): the directory is listed and tags matched. */
async function planBatchSend(
  ctx: EmailServiceContext,
  sessionId: string | null,
  args: SendPrepareArguments,
  template: PreparedTemplate,
  attachments: readonly string[],
  commonAttachments: readonly string[],
): Promise<PreparedBatch> {
  if (args.inputDirectory === undefined) {
    throw new EmailError('INVALID_ARGUMENTS', 'inputDirectory is required for batch mode', {
      path: 'inputDirectory',
    })
  }
  const batchInput = await resolveBatchInput(ctx, sessionId, args.inputDirectory)
  const plan: BatchPlan = planBatch({
    contacts: await readPlanContacts(ctx),
    tags: await readPlanTags(ctx),
    files: batchInput.files,
    recipientGroupTagIds: args.recipientGroupTagIds ?? [],
    ccGroupTagIds: args.ccGroupTagIds ?? [],
    commonAttachments,
  })
  return {
    mode: 'batch',
    messages: plan.messages.map((message) => ({
      group: message.attachmentTag,
      to: [...message.to],
      cc: [...message.cc],
      bcc: [],
      subject: template.subject,
      text: template.text,
      html: template.html,
      attachments: [
        ...message.tagAttachments.map((file) => join(batchInput.directory, file)),
        ...commonAttachments,
      ],
    })),
    summary: plan.messages.map((message) => ({
      group: message.attachmentTag,
      attachmentTag: message.attachmentTag,
      to: [...message.to],
      cc: [...message.cc],
      bcc: [],
      subject: template.subject,
      tagAttachmentNames: [...message.tagAttachments],
      commonAttachmentNames: commonAttachments.map((path) => basename(path)),
    })),
    ignoredFiles: [...plan.ignoredFiles],
    skippedTags: plan.skippedTags.map((skipped) => ({ ...skipped })),
  }
}
