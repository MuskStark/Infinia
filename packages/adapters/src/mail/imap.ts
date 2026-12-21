import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import type { ParsedMail } from 'mailparser'

import type {
  CollectedMessage,
  CollectedMeta,
  CollectRange,
  MailPort,
  MailServerConfig,
} from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * The IMAP half of the mail port (specs/mail R25/R27, S-28): ImapFlow for the
 * session and mailparser for the per-message parse. Everything the archive
 * card later dedupes on rides the server's stable UIDs — the search and the
 * fetch are UID-based (`{ uid: true }` on both) so sequence numbers never
 * enter the pipeline, and the mailbox's UIDVALIDITY gates the whole collect
 * (`IMAP_NO_STABLE_UIDS` when the server exposes none). The folder is opened
 * read-only through a mailbox lock; a range becomes a server-side
 * INTERNALDATE search at day granularity with inclusive bounds. The client
 * factory is injectable so tests run against fakes; the pure parts
 * (`metaFromParsed`, `rangeToSearchQuery`, `flattenFolders`) are exported for
 * the same reason.
 */

/** The selected mailbox facts this module reads. */
export interface ImapMailboxInfo {
  uidValidity?: bigint | number | undefined
}

/** One entry of the recursive LIST. */
export interface ImapListEntry {
  path: string
  flags?: ReadonlySet<string> | undefined
}

/** The mailbox lock handle. */
export interface ImapLock {
  release(): void
}

/** One fetched message: UID-based, with internal date and full source. */
export interface ImapFetchMessage {
  uid?: number | undefined
  internalDate?: Date | string | number | undefined
  source?: Buffer | Uint8Array | undefined
}

/** The INTERNALDATE search query a range maps onto (day granularity). */
export interface ImapSearchQuery {
  since?: Date | undefined
  before?: Date | undefined
}

/** The slice of an ImapFlow client this module drives. Injectable for tests. */
export interface ImapFlowClient {
  connect(): Promise<void>
  logout(): Promise<void>
  close(): void
  /** The currently selected mailbox, `false` when none is open. */
  readonly mailbox: ImapMailboxInfo | false
  list(): Promise<ImapListEntry[]>
  getMailboxLock(path: string, options?: { readOnly?: boolean }): Promise<ImapLock>
  /** UID-based search: the numbers it answers are UIDs. */
  search(query: ImapSearchQuery, options: { uid: true }): Promise<number[] | false | undefined>
  /** UID-based fetch: `range` lists UIDs. */
  fetch(
    range: number[],
    query: { uid: boolean; internalDate: boolean; source: boolean },
    options: { uid: true },
  ): AsyncGenerator<ImapFetchMessage>
}

/** The client options this module builds (a slice of ImapFlow's options). */
export interface ImapClientOptions {
  host: string
  port: number
  secure: boolean
  doSTARTTLS?: boolean | undefined
  auth: { user: string; pass: string }
  connectionTimeout: number
  greetingTimeout: number
  socketTimeout: number
  tls: {
    rejectUnauthorized: boolean
    checkServerIdentity?: (() => undefined) | undefined
  }
  logger: false
  verifyOnly?: boolean | undefined
}

export type ImapClientFactory = (options: ImapClientOptions) => ImapFlowClient

export const defaultClientFactory: ImapClientFactory = (options) => {
  const client = new ImapFlow(options)
  return {
    connect: () => client.connect(),
    logout: () => client.logout(),
    close: () => client.close(),
    get mailbox() {
      return client.mailbox
    },
    list: async () => client.list(),
    getMailboxLock: (path, lockOptions) => client.getMailboxLock(path, lockOptions),
    search: (query, searchOptions) => client.search(query, searchOptions),
    fetch: (range, query, fetchOptions) => client.fetch(range, query, fetchOptions),
  }
}

/** Whether the connection upgrades and how, per the R1 security mapping. */
function securityOf(config: MailServerConfig): Pick<ImapClientOptions, 'secure' | 'doSTARTTLS'> {
  if (config.security === 'ssl') return { secure: true }
  if (config.security === 'starttls') return { secure: false, doSTARTTLS: true }
  return { secure: false, doSTARTTLS: false }
}

/**
 * The ImapFlow client options for `config` (specs/mail R1): the security
 * mapping, the timeout on all three phases, the credentials and the TLS
 * checks. `mode: 'test'` marks a verify-only session (connect, authenticate,
 * automatic logout). Protocol chatter stays out of the host log.
 */
export function buildImapClientOptions(config: MailServerConfig, mode: 'test' | 'session'): ImapClientOptions {
  return {
    host: config.host,
    port: config.port,
    ...securityOf(config),
    auth: { user: config.auth.user, pass: config.auth.pass },
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
    tls: {
      rejectUnauthorized: !config.skipCertVerify,
      ...(config.skipCertVerify ? { checkServerIdentity: () => undefined } : {}),
    },
    logger: false,
    ...(mode === 'test' ? { verifyOnly: true } : {}),
  }
}

/** One address entry spelled like the archive metadata names it. */
function addressText(value: { name?: string; address?: string }): string | null {
  const address = value.address ?? ''
  const name = value.name ?? ''
  if (address !== '' && name !== '') return `${name} <${address}>`
  if (address !== '') return address
  if (name !== '') return name
  return null
}

function addressTexts(header: ParsedMail['to'] | ParsedMail['from']): string[] {
  const objects = Array.isArray(header) ? header : header === undefined ? [] : [header]
  const texts: string[] = []
  for (const object of objects) {
    for (const entry of object?.value ?? []) {
      const text = addressText(entry)
      if (text !== null) texts.push(text)
    }
  }
  return texts
}

/** Collapses whitespace runs to single spaces and trims. */
function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The HTML body with its tags stripped (the archive preview's HTML path). */
function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '')
}

/** Epoch milliseconds of a fetched INTERNALDATE, `null` when absent. */
function internalDateOf(value: ImapFetchMessage['internalDate']): number | null {
  if (value === undefined) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime()
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/** Any MIME part with an attachment disposition or a non-empty filename. */
function hasAttachmentOf(parsed: ParsedMail): boolean {
  return (parsed.attachments ?? []).some(
    (attachment) => attachment.contentDisposition === 'attachment' || (attachment.filename ?? '').trim() !== '',
  )
}

/**
 * The archive metadata of one parsed message (specs/mail R27): subject,
 * sender joined with `", "`, the recipient lists, the Date header as sentAt,
 * `internalDate` as receivedAt, the recursive attachment flag and the
 * whitespace-normalised ≤ 500-character body preview — text/plain verbatim,
 * else the HTML stripped of its tags.
 */
export function metaFromParsed(parsed: ParsedMail, internalDate?: number | null): CollectedMeta {
  const html = typeof parsed.html === 'string' ? parsed.html : ''
  const preview = normalizeWhitespace(parsed.text ?? stripTags(html))
  return {
    subject: parsed.subject ?? null,
    from: addressTexts(parsed.from).length > 0 ? addressTexts(parsed.from).join(', ') : null,
    recipients: {
      to: addressTexts(parsed.to),
      cc: addressTexts(parsed.cc),
      bcc: addressTexts(parsed.bcc),
    },
    sentAt: parsed.date instanceof Date && !Number.isNaN(parsed.date.getTime()) ? parsed.date.getTime() : null,
    receivedAt: internalDate ?? null,
    hasAttachment: hasAttachmentOf(parsed),
    bodyPreview: preview.slice(0, 500),
  }
}

/**
 * The INTERNALDATE search query of an inclusive range (specs/mail R25): day
 * granularity, so `since` is the first instant of the start's day and
 * `before` the first instant of the day AFTER the end's day — both in the
 * local timezone, matching the UI's local day boundaries. No bounds →
 * `undefined` (the caller fetches everything).
 */
export function rangeToSearchQuery(range: CollectRange): ImapSearchQuery | undefined {
  if (range.start === undefined && range.end === undefined) return undefined
  const query: ImapSearchQuery = {}
  if (range.start !== undefined) {
    const start = new Date(range.start)
    query.since = new Date(start.getFullYear(), start.getMonth(), start.getDate())
  }
  if (range.end !== undefined) {
    const end = new Date(range.end)
    query.before = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1)
  }
  return query
}

/**
 * The folder names that hold messages (specs/mail 接口): `\Noselect` entries
 * are dropped, INBOX (case-insensitive) is pinned first, the rest sorts
 * case-insensitively.
 */
export function flattenFolders(entries: ImapListEntry[]): string[] {
  const paths = entries
    .filter((entry) => !(entry.flags?.has('\\Noselect') === true))
    .map((entry) => entry.path.trim())
    .filter((path) => path !== '')
  const inbox = paths.find((path) => path.toUpperCase() === 'INBOX')
  const rest = paths.filter((path) => path !== inbox)
  rest.sort((a, b) => {
    const lowerA = a.toLowerCase()
    const lowerB = b.toLowerCase()
    if (lowerA !== lowerB) return lowerA < lowerB ? -1 : 1
    return a < b ? -1 : a > b ? 1 : 0
  })
  return inbox === undefined ? rest : [inbox, ...rest]
}

function errorAborted(): AdapterError {
  return new AdapterError('ABORTED', 'the mail call was aborted')
}

/** Every occurrence of the password becomes `<redacted>` (specs/mail R5). */
function redact(text: string, password: string): string {
  if (password === '') return text
  return text.split(password).join('<redacted>')
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
}

function hasMailboxMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'mailboxMissing' in error
    ? (error as { mailboxMissing: unknown }).mailboxMissing === true
    : false
}

function isTimeout(error: unknown): boolean {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current)
    const code = codeOf(current)
    if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || code === 'CONNECT_TIMEOUT' || code === 'GREETING_TIMEOUT') {
      return true
    }
    if (messageOf(current).toLowerCase().includes('timeout')) return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

function timeoutMessage(timeoutMs: number): string {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000))
  return `IMAP server did not respond within ${seconds}s. If this recurs, check the network path or the server's availability.`
}

/** Maps one IMAP failure onto the port's error surface (specs/mail R5/R25). */
function imapError(error: unknown, config: MailServerConfig, folder: string | null, action: string): AdapterError {
  if (hasMailboxMissing(error) || codeOf(error) === 'NotFound') {
    return new AdapterError('IMAP_FOLDER_UNKNOWN', `Unknown IMAP folder: ${folder ?? ''}`)
  }
  const detail = redact(messageOf(error), config.auth.pass)
  if (isTimeout(error)) return new AdapterError('IMAP_FAILED', `${action} failed: ${timeoutMessage(config.timeoutMs)}`)
  return new AdapterError('IMAP_FAILED', `${action} failed: ${detail}`)
}

/**
 * Runs `run` against the connected client, rejecting with `ABORTED` the
 * moment `signal` fires (the listener closes the client immediately so the
 * socket does not outlive the call). `finish` performs the clean logout.
 */
async function withClientAbort<T>(
  client: ImapFlowClient,
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (signal?.aborted === true) {
    client.close()
    throw errorAborted()
  }
  if (signal === undefined) return await run()
  let onAbort: (() => void) | undefined
  const aborts = new Promise<never>((_, reject) => {
    onAbort = () => {
      client.close()
      reject(errorAborted())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([run(), aborts])
  } finally {
    if (onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  }
}

/** Logout, falling back to a hard close when the session is already gone. */
async function finish(client: ImapFlowClient): Promise<void> {
  try {
    await client.logout()
  } catch {
    try {
      client.close()
    } catch {
      // already gone
    }
  }
}

async function runSession(
  client: ImapFlowClient,
  config: MailServerConfig,
  folder: string,
  range: CollectRange,
  sink: (message: CollectedMessage) => Promise<void>,
): Promise<void> {
  const lock = await client.getMailboxLock(folder, { readOnly: true })
  try {
    // R25: the server must expose stable UIDs — no UIDVALIDITY, no collect.
    const selected = client.mailbox
    const uidValidity = selected === false ? undefined : selected.uidValidity
    if (typeof uidValidity !== 'bigint' && typeof uidValidity !== 'number') {
      throw new AdapterError('IMAP_NO_STABLE_UIDS', 'IMAP server does not expose stable message UIDs')
    }
    if (Number(uidValidity) === 0) {
      throw new AdapterError('IMAP_NO_STABLE_UIDS', 'IMAP server does not expose stable message UIDs')
    }
    const query = rangeToSearchQuery(range)
    const uids = await client.search(query ?? {}, { uid: true })
    if (uids === false || uids === undefined) {
      throw new AdapterError('IMAP_FAILED', 'the IMAP server rejected the message search')
    }
    for (const uid of [...uids].sort((a, b) => a - b)) {
      for await (const message of client.fetch([uid], { uid: true, internalDate: true, source: true }, { uid: true })) {
        if (message.source === undefined) continue // vanished between search and fetch
        const raw = new Uint8Array(message.source)
        const parsed = await simpleParser(Buffer.from(raw))
        await sink({
          uid: String(message.uid ?? uid),
          internalDate: internalDateOf(message.internalDate),
          raw,
          meta: metaFromParsed(parsed, internalDateOf(message.internalDate)),
        })
      }
    }
  } finally {
    lock.release()
  }
}

/**
 * The IMAP half of the node mail port (specs/mail R25/R27). `testImap`
 * connects and authenticates only; `listFolders` walks the recursive LIST;
 * `collect` streams every message of the folder (or of the inclusive
 * INTERNALDATE range) to the sink one at a time in UID order, parsed with
 * mailparser into `CollectedMeta`.
 */
export function createImapFlowMailPort(createClient: ImapClientFactory = defaultClientFactory): Pick<
  MailPort,
  'testImap' | 'listFolders' | 'collect'
> {
  return {
    async testImap(config: MailServerConfig, signal?: AbortSignal): Promise<void> {
      const client = createClient(buildImapClientOptions(config, 'test'))
      try {
        await withClientAbort(client, signal, () => client.connect())
      } catch (error) {
        if (error instanceof AdapterError) throw error
        throw imapError(error, config, null, 'IMAP connection test')
      } finally {
        await finish(client)
      }
    },

    async listFolders(config: MailServerConfig, signal?: AbortSignal): Promise<string[]> {
      const client = createClient(buildImapClientOptions(config, 'session'))
      try {
        const entries = await withClientAbort(client, signal, async () => {
          await client.connect()
          return await client.list()
        })
        return flattenFolders(entries)
      } catch (error) {
        if (error instanceof AdapterError) throw error
        throw imapError(error, config, null, 'IMAP folder listing')
      } finally {
        await finish(client)
      }
    },

    async collect(
      config: MailServerConfig,
      folder: string,
      range: CollectRange,
      sink: (message: CollectedMessage) => Promise<void>,
      signal?: AbortSignal,
    ): Promise<void> {
      const client = createClient(buildImapClientOptions(config, 'session'))
      try {
        // The session connects first — without it ImapFlow answers every
        // command with "Connection not available" (found against a live
        // server on the real host).
        await withClientAbort(client, signal, async () => {
          await client.connect()
          await runSession(client, config, folder, range, sink)
        })
      } catch (error) {
        if (error instanceof AdapterError) throw error
        throw imapError(error, config, folder, 'IMAP collection')
      } finally {
        await finish(client)
      }
    },
  }
}
