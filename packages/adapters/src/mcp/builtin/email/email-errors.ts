/**
 * The error surface of the built-in `email` server (specs/mail 接口, S-28):
 * one class carrying every code the spec names, answered as the spec's error
 * shape — `isError` plus one text `<CODE>: <English message>` and the
 * structured `{ error: { code, message, details? } }`. The English developer
 * message is the only text the server writes; user-facing wording lives in
 * the frontend i18n layer.
 */

export type EmailErrorCode =
  /** The call's arguments failed the strict envelope (unknown key, wrong type). */
  | 'INVALID_ARGUMENTS'
  /** The call has no workspace to resolve a relative path against. */
  | 'WORKSPACE_UNAVAILABLE'
  /** A referenced file path does not exist (import source, attachment, `.eml`). */
  | 'FILE_NOT_FOUND'
  /** A relative path resolved outside its workspace root. */
  | 'PATH_OUTSIDE_ROOT'
  /** No account with the given id. */
  | 'ACCOUNT_NOT_FOUND'
  /** The account carries a `SENDING` or unexpired `PENDING` send and cannot be deleted (R4). */
  | 'ACCOUNT_HAS_OPEN_SEND'
  /** The account has no IMAP configuration for a collect, test or folder call (R5). */
  | 'IMAP_NOT_CONFIGURED'
  /** The named IMAP folder does not exist (R25). */
  | 'IMAP_FOLDER_UNKNOWN'
  /** The IMAP server exposes no stable UIDVALIDITY to archive against (R25). */
  | 'IMAP_NO_STABLE_UIDS'
  /** A tag name already exists, compared case-insensitively (R7). */
  | 'TAG_EXISTS'
  /** No contact with the given id. */
  | 'CONTACT_NOT_FOUND'
  /** No tag with the given id. */
  | 'TAG_NOT_FOUND'
  /** An import file has no email column under the known aliases (R12). */
  | 'EMAIL_COLUMN_MISSING'
  /** No send confirmation with the given id (R21). */
  | 'CONFIRMATION_NOT_FOUND'
  /** No archive job with the given id (R28). */
  | 'JOB_NOT_FOUND'
  /** The archive job exists but has already finished — a cancel came too late (R28). */
  | 'JOB_NOT_RUNNING'
  /** No archived message with the given id (R29). */
  | 'ARCHIVE_NOT_FOUND'
  /** Subject or a recipient contains CR/LF — the header-injection guard (R17). */
  | 'HEADER_LINE_BREAK'
  /** A message without a subject (R17). */
  | 'SUBJECT_REQUIRED'
  /** A single send without direct recipients or contact tag ids (R18). */
  | 'RECIPIENTS_REQUIRED'
  /** A message with neither plain text nor HTML body (R17). */
  | 'MESSAGE_BODY_REQUIRED'
  /** An attachment path is not an existing regular file (R17, E5). */
  | 'ATTACHMENT_MISSING'
  /** The batch input directory does not exist (R19). */
  | 'BATCH_DIR_MISSING'
  /** The archive range's start is after its end (R25). */
  | 'START_AFTER_END'
  /** A persistence write failed (metadata write failures undo the `.eml`, R26). */
  | 'WRITE_FAILED'
  /** An SMTP delivery failed for one message of a confirmation (R22, E6). */
  | 'SEND_FAILED'
  /** A connection test (R5) could not reach or log into the server; the message names the protocol. */
  | 'CONNECTION_FAILED'
  /** The credential key file is missing or a sealed value failed its integrity check (R2). */
  | 'SECRET_LOCKED'
  /** Anything else — an unexpected throw answered with the generic code. */
  | 'INTERNAL_ERROR'

/** Error with a stable machine-readable code for the email domain. */
export class EmailError extends Error {
  readonly code: EmailErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: EmailErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'EmailError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
