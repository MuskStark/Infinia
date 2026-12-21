import { basename } from 'node:path'

import type { PlannedMessage, SendMode } from './email-types.js'

/**
 * The confirmation summary (specs/mail R20, R34): the `[{group, label,
 * value}]` rows the confirmation dialog and the `send_prepare` answer carry —
 * meta rows first, one group per planned message, the batch extras last.
 * Bodies never appear (R24); values are display strings, empty where not
 * applicable.
 */

/** One summary row; `group` is `null` for the meta rows. */
export interface ConfirmationSummaryRow {
  group: string | null
  label: string
  value: string
}

/** The per-message inputs of the summary, one entry per planned message. */
export interface SummaryMessage {
  group: string
  /** The attachment tag; empty outside the batch mode. */
  attachmentTag: string
  to: readonly string[]
  cc: readonly string[]
  bcc: readonly string[]
  subject: string
  /** The tag's file names (batch) or the message's attachment names. */
  tagAttachmentNames: readonly string[]
  commonAttachmentNames: readonly string[]
}

/** Labels the per-message rows carry, in row order (digest §2.2). */
const MESSAGE_LABELS = [
  'attachment_tag',
  'to',
  'cc',
  'bcc',
  'subject',
  'tag_attachments',
  'common_attachments',
] as const

function joined(values: readonly string[]): string {
  return values.join(', ')
}

function namesOf(paths: readonly string[]): string[] {
  return paths.map((path) => basename(path))
}

/** Builds the summary of a `single` or `tags` plan message. */
export function summaryMessageOfPlanned(
  message: PlannedMessage,
  attachmentTag = '',
  tagAttachmentNames: readonly string[] = [],
): SummaryMessage {
  return {
    group: message.group,
    attachmentTag,
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    tagAttachmentNames,
    commonAttachmentNames: namesOf(message.attachments),
  }
}

/** Builds the summary rows of one confirmation (R20; never the bodies). */
export function confirmationSummary(input: {
  accountId: number
  mode: SendMode
  messages: readonly SummaryMessage[]
  ignoredFiles?: readonly string[]
  skippedTags?: ReadonlyArray<{ attachmentTag: string; reason: string }>
}): ConfirmationSummaryRow[] {
  const rows: ConfirmationSummaryRow[] = [
    { group: null, label: 'account', value: String(input.accountId) },
    { group: null, label: 'mode', value: input.mode },
    { group: null, label: 'messages', value: String(input.messages.length) },
  ]
  for (const message of input.messages) {
    const values: Record<(typeof MESSAGE_LABELS)[number], string> = {
      attachment_tag: message.attachmentTag,
      to: joined(message.to),
      cc: joined(message.cc),
      bcc: joined(message.bcc),
      subject: message.subject,
      tag_attachments: joined(message.tagAttachmentNames),
      common_attachments: joined(message.commonAttachmentNames),
    }
    for (const label of MESSAGE_LABELS) {
      rows.push({ group: message.group, label, value: values[label] })
    }
  }
  rows.push({ group: null, label: 'ignored_files', value: joined(input.ignoredFiles ?? []) })
  rows.push({
    group: null,
    label: 'skipped_tags',
    value: joined((input.skippedTags ?? []).map((tag) => `${tag.attachmentTag} (${tag.reason})`)),
  })
  return rows
}
