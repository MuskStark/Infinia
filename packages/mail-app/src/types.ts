/** Shapes of the spec's 接口 table (specs/mail) plus parse helpers; every result is read defensively. */

import { idStr, idStrArray } from './ids.js'

export type Locale = 'zh' | 'en'

export type Security = 'plain' | 'starttls' | 'ssl'

export interface AccountView {
  id: string
  displayName: string
  email: string
  smtp: { host: string; port: number; security: Security; timeoutSeconds: number; skipCertVerify: boolean }
  imap: { host: string; port: number; security: Security; skipCertVerify: boolean } | null
  isDefault: boolean
  passwordConfigured: boolean
}

export interface Contact {
  id: string
  email: string
  nickname: string
  notes: string
  tagIds: string[]
}

export interface Tag {
  id: string
  name: string
}

export type DuplicateMode = 'merge' | 'skip' | 'overwrite'

export interface ImportRowError {
  row: number
  message: string
}

export interface ImportPreview {
  rowsTotal: number
  rowsValid: number
  created: number
  merged: number
  skipped: number
  createdTags: string[]
  errors: ImportRowError[]
}

export interface ImportResult {
  created: number
  merged: number
  skipped: number
  tagsCreated: number
  tagsAssigned: number
  errors: ImportRowError[]
}

export interface BatchMessage {
  attachmentTag: string
  to: string[]
  cc: string[]
  tagAttachments: string[]
  commonAttachments: string[]
}

export interface SkippedTag {
  attachmentTag: string
  reason: string
}

export interface BatchPreview {
  messages: BatchMessage[]
  ignoredFiles: string[]
  skippedTags: SkippedTag[]
  messageCount: number
}

export interface SummaryRow {
  group: string | null
  label: string
  value: string
}

export interface PreparedSend {
  confirmationId: string
  expiresAt: string
  summary: SummaryRow[]
  messageCount: number
}

export type TaskStatus = 'PENDING' | 'SENDING' | 'COMPLETED' | 'PARTIAL_FAILED' | 'FAILED' | 'REJECTED' | 'EXPIRED'

export interface SendStatus {
  confirmationId: string
  status: TaskStatus
  sentCount: number
  totalCount: number
  succeeded: number | null
  failed: number | null
  failedRecipients: string[]
}

export interface SendTask {
  confirmationId: string
  mode: string
  status: TaskStatus
  updatedAt: string
  accountId: string
}

export interface SentMessage {
  id: string
  subject: string
  accountEmail: string
  status: string
  sentAt: string
  errorMessage: string
  recipients: string[]
}

export interface RecordsPage {
  tasks: SendTask[]
  messages: SentMessage[]
}

export interface ArchiveMessage {
  id: string
  accountEmail: string
  folder: string
  subject: string
  sender: string
  recipients: string[]
  sentAt: string
  receivedAt: string
  archivedAt: string
  hasAttachment: boolean
  bodyPreview: string
  emlPath: string
}

export type ArchiveJobStatus = 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED'

export interface ArchiveJob {
  jobId: string
  status: ArchiveJobStatus
  done: boolean
  processed: number
  newArchived: number
  skippedDuplicates: number
  failures: number
  error: string
}

export interface ArchiveJobResult {
  newArchived: number
  skippedDuplicates: number
  failures: number
}

/** Parameter payloads — one interface per tool so tests can pin the exact wire shapes. */

export interface AccountSaveParams {
  id?: string
  displayName: string
  email: string
  password?: string
  smtpHost: string
  smtpPort: number
  smtpSecurity: Security
  smtpTimeoutSeconds?: number
  smtpSkipCertVerify?: boolean
  imapHost?: string
  imapPort?: number
  imapSecurity?: Security
  imapSkipCertVerify?: boolean
  default?: boolean
}

export interface ContactSaveParams {
  id?: string
  email: string
  nickname?: string
  notes?: string
  tagIds?: string[]
}

export interface ContactsQueryParams {
  query?: string
  tagIds?: string[]
  offset?: number
  limit?: number
}

export interface ContactsImportParams {
  sourceFile: string
  duplicateMode?: DuplicateMode
  tagDelimiter?: string
}

export interface BatchParams {
  inputDirectory: string
  recipientGroupTagIds: string[]
  ccGroupTagIds?: string[]
  subject: string
  text?: string
  html?: string
  commonAttachments?: string[]
}

export interface SendPrepareParams {
  mode: 'single' | 'batch'
  accountId: string
  subject: string
  text?: string
  html?: string
  to?: string[]
  cc?: string[]
  recipientTagIds?: string[]
  inputDirectory?: string
  recipientGroupTagIds?: string[]
  ccGroupTagIds?: string[]
  commonAttachments?: string[]
}

export interface ArchiveStartParams {
  accountId: string
  folder: string
  outputDirectory: string
  start?: string
  end?: string
}

export interface ArchiveQueryParams {
  accountId?: string
  folder?: string
  sender?: string
  subject?: string
  start?: string
  end?: string
  offset?: number
  limit?: number
}

export interface RecordsQueryParams {
  confirmationId?: string
  taskStatus?: string
  messageStatus?: string
  query?: string
  offset?: number
  limit?: number
}

/* ── parse helpers ─────────────────────────────────────────────────────────── */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function bool(value: unknown): boolean {
  return value === true
}

export function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function optStr(value: unknown): string | undefined {
  const text = str(value)
  return text === '' ? undefined : text
}

export function optNum(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function security(value: unknown): Security {
  return value === 'starttls' || value === 'ssl' || value === 'plain' ? value : 'plain'
}

export function asAccount(value: unknown): AccountView {
  const record = isRecord(value) ? value : {}
  const smtp = isRecord(record['smtp']) ? record['smtp'] : {}
  const imap = isRecord(record['imap']) ? record['imap'] : null
  return {
    id: idStr(record['id']),
    displayName: str(record['displayName']),
    email: str(record['email']),
    smtp: {
      host: str(smtp['host']),
      port: num(smtp['port']),
      security: security(smtp['security']),
      timeoutSeconds: num(smtp['timeoutSeconds']),
      skipCertVerify: bool(smtp['skipCertVerify']),
    },
    imap:
      imap === null
        ? null
        : {
            host: str(imap['host']),
            port: num(imap['port']),
            security: security(imap['security']),
            skipCertVerify: bool(imap['skipCertVerify']),
          },
    isDefault: bool(record['isDefault']),
    passwordConfigured: bool(record['passwordConfigured']),
  }
}

export function asContact(value: unknown): Contact {
  const record = isRecord(value) ? value : {}
  return {
    id: idStr(record['id']),
    email: str(record['email']),
    nickname: str(record['nickname']),
    notes: str(record['notes']),
    tagIds: idStrArray(record['tagIds']),
  }
}

export function asTag(value: unknown): Tag {
  const record = isRecord(value) ? value : {}
  return { id: idStr(record['id']), name: str(record['name']) }
}

export function asImportPreview(value: unknown): ImportPreview {
  const record = isRecord(value) ? value : {}
  return {
    rowsTotal: num(record['rowsTotal']),
    rowsValid: num(record['rowsValid']),
    created: num(record['created']),
    merged: num(record['merged']),
    skipped: num(record['skipped']),
    createdTags: strArray(record['createdTags']),
    errors: rowErrors(record['errors']),
  }
}

export function asImportResult(value: unknown): ImportResult {
  const record = isRecord(value) ? value : {}
  return {
    created: num(record['created']),
    merged: num(record['merged']),
    skipped: num(record['skipped']),
    tagsCreated: num(record['tagsCreated']),
    tagsAssigned: num(record['tagsAssigned']),
    errors: rowErrors(record['errors']),
  }
}

function rowErrors(value: unknown): ImportRowError[] {
  return Array.isArray(value)
    ? value.filter(isRecord).map(error => ({ row: num(error['row']), message: str(error['message']) }))
    : []
}

export function asBatchPreview(value: unknown): BatchPreview {
  const record = isRecord(value) ? value : {}
  const messages = Array.isArray(record['messages']) ? record['messages'] : []
  const skipped = Array.isArray(record['skippedTags']) ? record['skippedTags'] : []
  return {
    messages: messages.filter(isRecord).map(message => ({
      attachmentTag: str(message['attachmentTag']),
      to: strArray(message['to']),
      cc: strArray(message['cc']),
      tagAttachments: strArray(message['tagAttachments']),
      commonAttachments: strArray(message['commonAttachments']),
    })),
    ignoredFiles: strArray(record['ignoredFiles']),
    skippedTags: skipped
      .filter(isRecord)
      .map(tag => ({ attachmentTag: str(tag['attachmentTag']), reason: str(tag['reason']) })),
    messageCount: num(record['messageCount']),
  }
}

export function asPreparedSend(value: unknown): PreparedSend {
  const record = isRecord(value) ? value : {}
  const summary = Array.isArray(record['summary']) ? record['summary'] : []
  return {
    confirmationId: str(record['confirmationId']),
    expiresAt: str(record['expiresAt']),
    summary: summary.filter(isRecord).map(row => ({
      group: typeof row['group'] === 'string' ? row['group'] : null,
      label: str(row['label']),
      value: str(row['value']),
    })),
    messageCount: num(record['messageCount']),
  }
}

export function asSendStatus(value: unknown): SendStatus {
  const record = isRecord(value) ? value : {}
  return {
    confirmationId: str(record['confirmationId']),
    status: taskStatus(record['status']),
    sentCount: num(record['sentCount']),
    totalCount: num(record['totalCount']),
    succeeded: optNum(record['succeeded']) ?? null,
    failed: optNum(record['failed']) ?? null,
    failedRecipients: strArray(record['failedRecipients']),
  }
}

function taskStatus(value: unknown): TaskStatus {
  return value === 'SENDING' || value === 'COMPLETED' || value === 'PARTIAL_FAILED' || value === 'FAILED' || value === 'REJECTED' || value === 'EXPIRED'
    ? value
    : 'PENDING'
}

export function asSendTask(value: unknown): SendTask {
  const record = isRecord(value) ? value : {}
  return {
    confirmationId: str(record['confirmationId']),
    mode: str(record['mode']),
    status: taskStatus(record['status']),
    updatedAt: str(record['updatedAt']),
    accountId: str(record['accountId']),
  }
}

/** The recipients of one sent message: the contract returns metadata plus recipients; the
 * old wire carried a `recipientsJson` string of `{to,cc,bcc}` — read both shapes flat. */
export function asSentMessage(value: unknown): SentMessage {
  const record = isRecord(value) ? value : {}
  return {
    id: idStr(record['id']),
    subject: str(record['subject']),
    accountEmail: str(record['accountEmail']),
    status: str(record['status']),
    sentAt: str(record['sentAt']),
    errorMessage: str(record['errorMessage']),
    recipients: parseRecipients(record['recipients'] ?? record['recipientsJson']),
  }
}

export function parseRecipients(value: unknown): string[] {
  const direct = strArray(value)
  if (direct.length > 0) return direct
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return parseRecipients(JSON.parse(value) as unknown)
    } catch {
      return []
    }
  }
  if (isRecord(value)) {
    return [...strArray(value['to']), ...strArray(value['cc']), ...strArray(value['bcc'])]
  }
  return []
}

export function asRecordsPage(value: unknown): RecordsPage {
  const record = isRecord(value) ? value : {}
  const tasks = Array.isArray(record['tasks']) ? record['tasks'] : []
  const messages = Array.isArray(record['messages']) ? record['messages'] : []
  return {
    tasks: tasks.filter(isRecord).map(asSendTask),
    messages: messages.filter(isRecord).map(asSentMessage),
  }
}

export function asArchiveMessage(value: unknown): ArchiveMessage {
  const record = isRecord(value) ? value : {}
  return {
    id: idStr(record['id']),
    accountEmail: str(record['accountEmail']),
    folder: str(record['folder']),
    subject: str(record['subject']),
    sender: str(record['from'] ?? record['sender']),
    recipients: parseRecipients(record['recipients']),
    sentAt: str(record['sentAt']),
    receivedAt: str(record['receivedAt']),
    archivedAt: str(record['archivedAt']),
    hasAttachment: bool(record['hasAttachment']),
    bodyPreview: str(record['bodyPreview']),
    emlPath: str(record['emlPath']),
  }
}

/** A progress line `<done>/<total> new=<n> skipped=<n> failed=<n>` (R28); the streaming server
 * writes `?` for an unknown total (`total: null`); null when the line is not one. */
export function parseProgressLine(line: string): { done: number; total: number | null; fresh: number; skipped: number; failed: number } | null {
  const match = /(\d+)\/(\d+|\?)\s+new=(\d+)\s+skipped=(\d+)\s+failed=(\d+)/.exec(line)
  if (match === null) return null
  return {
    done: Number(match[1]),
    total: match[2] === '?' ? null : Number(match[2]),
    fresh: Number(match[3]),
    skipped: Number(match[4]),
    failed: Number(match[5]),
  }
}
