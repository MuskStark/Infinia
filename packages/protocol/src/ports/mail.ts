/// <reference types="node" />

/**
 * Mail transport port (specs/mail S-28): the only way the Email Center's
 * engine reaches a mail server. The core never opens a socket — adapters
 * provide SMTP (nodemailer) and IMAP (ImapFlow + mailparser) implementations
 * at the composition root. Secrets arrive here already decrypted; nothing in
 * this file is ever logged or returned by a tool.
 */

/** How the transport encrypts the connection (specs/mail R1). */
export const MailSecurity = ['plain', 'starttls', 'ssl'] as const
export type MailSecurity = (typeof MailSecurity)[number]

/** One server's connection facts plus the decrypted credential. */
export interface MailServerConfig {
  host: string
  port: number
  security: MailSecurity
  /** Connect/read/write timeout; specs/mail R1 keeps it 5–600 s. */
  timeoutMs: number
  /** Skip TLS certificate verification (opt-in per account, warned in the UI). */
  skipCertVerify: boolean
  auth: { user: string; pass: string }
}

/** An attachment read from disk by the caller; `path` is absolute. */
export interface OutgoingAttachment {
  filename: string
  path: string
}

/** One message to transmit (specs/mail R17 already validated it). */
export interface OutgoingMessage {
  from: { name: string; address: string }
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text?: string
  html?: string
  attachments: OutgoingAttachment[]
}

/** Envelope metadata of a collected message (specs/mail R27); never the body. */
export interface CollectedMeta {
  subject: string | null
  from: string | null
  recipients: { to: string[]; cc: string[]; bcc: string[] }
  sentAt: number | null
  receivedAt: number | null
  hasAttachment: boolean
  /** Whitespace-normalised, at most 500 characters (specs/mail R27). */
  bodyPreview: string
}

/** One message handed to the collect sink (specs/mail R25). */
export interface CollectedMessage {
  /** The server's stable UID, as a decimal string. */
  uid: string
  /** INTERNALDATE, milliseconds since the epoch; null when the server gave none. */
  internalDate: number | null
  /** The complete RFC 822 message. */
  raw: Uint8Array
  meta: CollectedMeta
}

/** An inclusive internal-date range (millisecond since the epoch). */
export interface CollectRange {
  start?: number
  end?: number
}

export interface MailPort {
  /** Connects and authenticates over SMTP; sends nothing. Rejects on failure. */
  testSmtp(config: MailServerConfig, signal?: AbortSignal): Promise<void>
  /** Sends one message; resolves with the server's message id. */
  send(config: MailServerConfig, message: OutgoingMessage, signal?: AbortSignal): Promise<{ messageId: string }>
  /** Connects and authenticates over IMAP; fetches nothing. Rejects on failure. */
  testImap(config: MailServerConfig, signal?: AbortSignal): Promise<void>
  /** Names of the folders that hold messages, INBOX first (specs/mail 接口). */
  listFolders(config: MailServerConfig, signal?: AbortSignal): Promise<string[]>
  /**
   * Streams every message of `folder` inside `range` (all of them without a
   * range) to `sink`, one at a time, in UID order. A sink rejection fails
   * the whole call (the caller isolates per-message errors itself).
   */
  collect(
    config: MailServerConfig,
    folder: string,
    range: CollectRange,
    sink: (message: CollectedMessage) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<void>
}
