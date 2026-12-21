/**
 * The stored and wire shapes of the Email Center (specs/mail S-28 接口
 * table). ONE definition for every domain card: the persistence documents of
 * `MailStore` (keys `mail.accounts` / `mail.tags` / `mail.contacts` /
 * `mail.sends` / `mail.sentLog` / `mail.archive`) and the account view every
 * tool answers. Passwords never appear here — the sealed form lives in the
 * private column of the account document and is stripped by `accountView`.
 * The stored shapes are object type aliases (not interfaces) so their arrays
 * carry the implicit index signature the store documents need.
 */

import type { MailSecurity } from '@infinia/v2-protocol'

/** One server's connection facts without the credential (specs/mail R1). */
export type MailServerFields = {
  host: string
  port: number
  security: MailSecurity
  timeoutSeconds: number
  skipCertVerify: boolean
}

/** The `mail.accounts` document: one element per account. */
export type AccountRecord = {
  id: number
  displayName: string
  email: string
  /** `SecretPort`-sealed password; `null` only for a record that failed to seal (never returned). */
  passwordSealed: string
  smtp: MailServerFields
  /** `null` = IMAP not configured (R1). */
  imap: MailServerFields | null
  isDefault: boolean
  /** ISO-8601 UTC. */
  createdAt: string
}

/** The account view every tool answers: no password, sealed or plain (R2). */
export type AccountView = {
  id: number
  displayName: string
  email: string
  smtp: MailServerFields
  imap: MailServerFields | null
  isDefault: boolean
  passwordConfigured: boolean
}

/** The `mail.tags` document. */
export type TagRecord = {
  id: number
  name: string
}

/** The `mail.contacts` document. */
export type ContactRecord = {
  id: number
  email: string
  nickname: string | null
  notes: string | null
  tagIds: number[]
  /** ISO-8601 UTC. */
  createdAt: string
}

export type SendMode = 'single' | 'tags' | 'batch'

export type SendStatus = 'PENDING' | 'SENDING' | 'COMPLETED' | 'PARTIAL_FAILED' | 'FAILED' | 'REJECTED' | 'EXPIRED'

/** One message of a confirmation: what will be sent, verbatim. */
export type PlannedMessage = {
  /** Attachment tag for `batch`, the synthetic group for `tags`, `"Message N"` for `single`. */
  group: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text: string
  html: string
  /** Absolute paths. */
  attachments: string[]
}

/** The `mail.sends` document: one pending or finished confirmation (R20–R23). */
export type SendTaskRecord = {
  confirmationId: string
  accountId: number
  mode: SendMode
  status: SendStatus
  /** Epoch milliseconds. */
  expiresAt: number
  /** Epoch milliseconds; advanced with every sent message while SENDING (R22). */
  updatedAt: number
  sentCount: number
  totalCount: number
  messages: PlannedMessage[]
  /** Epoch milliseconds of the terminal state; `null` while pending/sending. */
  finishedAt: number | null
}

export type MessageStatus = 'SUCCESS' | 'FAILED'

/** The `mail.sentLog` document: append-only audit (R22). */
export type SentLogRecord = {
  id: number
  confirmationId: string | null
  accountEmail: string
  recipients: { to: string[]; cc: string[]; bcc: string[] }
  subject: string
  /** File names. */
  attachments: string[]
  status: MessageStatus
  errorMessage: string | null
  /** Epoch milliseconds. */
  sentAt: number
}

/** The `mail.archive` document: metadata of one collected message (R27). */
export type ArchiveRecord = {
  id: number
  accountId: number
  accountEmail: string
  folder: string
  uid: string
  subject: string | null
  from: string | null
  recipients: { to: string[]; cc: string[]; bcc: string[] }
  /** Epoch milliseconds; `null` when the header had none. */
  sentAt: number | null
  receivedAt: number | null
  hasAttachment: boolean
  bodyPreview: string
  /** Absolute path of the `.eml`. */
  emlPath: string
  /** Epoch milliseconds. */
  archivedAt: number
}

/** Strips the sealed password and reports whether one is stored. */
export function accountView(record: AccountRecord): AccountView {
  return {
    id: record.id,
    displayName: record.displayName,
    email: record.email,
    smtp: { ...record.smtp },
    imap: record.imap === null ? null : { ...record.imap },
    isDefault: record.isDefault,
    passwordConfigured: record.passwordSealed !== '',
  }
}

/** The view of a stored contact (the wire shape of `contact_save` / `contacts_query`). */
export function contactView(record: ContactRecord): ContactRecord {
  return { ...record, tagIds: [...record.tagIds] }
}
