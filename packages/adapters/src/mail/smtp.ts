import nodemailer from 'nodemailer'

import type { MailPort, MailServerConfig, OutgoingMessage } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * The SMTP half of the mail port (specs/mail R1/R5, S-28): one nodemailer
 * transport per call, built from the account's `MailServerConfig`. The
 * security mapping follows R1 — `ssl` is implicit TLS, `starttls` forces the
 * upgrade, `plain` never upgrades — and the account's timeout applies to the
 * connection, the greeting and the socket alike (the old worker's lesson:
 * intranet gateways sit on every phase). Error text never contains the
 * password (it is replaced with `<redacted>`, R5), and a timeout in the cause
 * chain becomes the actionable "did not respond" wording. The transport
 * factory is injectable so tests never touch the network.
 */

/** The transport options this module builds (a slice of nodemailer's SMTP options). */
export interface BuiltSmtpOptions {
  host: string
  port: number
  secure: boolean
  requireTLS?: boolean | undefined
  ignoreTLS?: boolean | undefined
  connectionTimeout: number
  greetingTimeout: number
  socketTimeout: number
  auth: { user: string; pass: string }
  tls: {
    rejectUnauthorized: boolean
    checkServerIdentity?: (() => undefined) | undefined
  }
}

/** One message handed to the transport. */
export interface SmtpSendMessage {
  from: { name: string; address: string }
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  text?: string
  html?: string
  attachments: { filename: string; path: string }[]
}

/** The slice of a nodemailer transporter this port drives. */
export interface MailSmtpTransport {
  verify(): Promise<true>
  sendMail(message: SmtpSendMessage): Promise<{ messageId: string }>
  close(options?: { force?: boolean }): void
}

/** Builds one transport from the mapped options. Injectable for tests. */
export type MailSmtpTransportFactory = (options: BuiltSmtpOptions) => MailSmtpTransport

export const defaultTransportFactory: MailSmtpTransportFactory = (options) => {
  const transporter = nodemailer.createTransport(options)
  return {
    verify: () => transporter.verify(),
    sendMail: (message) => transporter.sendMail(message),
    close: (force) => transporter.close(force),
  }
}

/**
 * The nodemailer transport options for `config` (specs/mail R1): the security
 * mapping, the timeout on all three phases, the credentials and the TLS
 * checks. `skipCertVerify` drops certificate verification AND the server
 * identity check — and only then.
 */
export function buildSmtpOptions(config: MailServerConfig): BuiltSmtpOptions {
  const security: Pick<BuiltSmtpOptions, 'secure' | 'requireTLS' | 'ignoreTLS'> =
    config.security === 'ssl'
      ? { secure: true }
      : config.security === 'starttls'
        ? { secure: false, requireTLS: true }
        : { secure: false, ignoreTLS: true }
  return {
    host: config.host,
    port: config.port,
    ...security,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
    auth: { user: config.auth.user, pass: config.auth.pass },
    tls: {
      rejectUnauthorized: !config.skipCertVerify,
      ...(config.skipCertVerify ? { checkServerIdentity: () => undefined } : {}),
    },
  }
}

/** Every occurrence of the password becomes `<redacted>` (specs/mail R5). */
function redact(text: string, password: string): string {
  if (password === '') return text
  return text.split(password).join('<redacted>')
}

/** The error's own message, through `cause` chains and non-Error throws. */
function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/** The error plus every `cause`, nearest first. */
function* causeChain(error: unknown): Generator<unknown> {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (typeof current === 'object' && current !== null && !seen.has(current)) {
    seen.add(current)
    yield current
    current = (current as { cause?: unknown }).cause
  }
}

/** Whether the failure looks like a timeout (code or message, causes included). */
function isTimeout(error: unknown): boolean {
  for (const item of causeChain(error)) {
    const code = typeof item === 'object' && item !== null && 'code' in item ? String((item as { code: unknown }).code) : ''
    if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || code === 'CONNECT_TIMEOUT') return true
    const text = messageOf(item).toLowerCase()
    if (text.includes('timeout') || text.includes('timed out')) return true
  }
  return false
}

/** The actionable timeout wording (specs/mail R5, the old worker's text). */
function timeoutMessage(timeoutMs: number): string {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000))
  return (
    `SMTP server did not respond within ${seconds}s. ` +
    "If this recurs, raise the account's SMTP timeout setting or check the network path " +
    '(some intranet mail gateways hold the connection for auditing before answering).'
  )
}

function errorAborted(): AdapterError {
  return new AdapterError('ABORTED', 'the mail call was aborted')
}

/**
 * Runs `run`, rejecting with `ABORTED` (and calling `cancel`) the moment
 * `signal` fires — nodemailer does not take a signal itself. An already-fired
 * signal rejects before `run` starts.
 */
async function withAbort<T>(
  signal: AbortSignal | undefined,
  cancel: () => void,
  run: () => Promise<T>,
): Promise<T> {
  if (signal?.aborted === true) {
    cancel()
    throw errorAborted()
  }
  if (signal === undefined) return await run()
  let onAbort: (() => void) | undefined
  const aborts = new Promise<never>((_, reject) => {
    onAbort = () => {
      cancel()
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

/** Maps one transport failure onto the port's error surface (R5). */
function smtpError(error: unknown, config: MailServerConfig, action: string): AdapterError {
  const detail = redact(messageOf(error), config.auth.pass)
  if (isTimeout(error)) return new AdapterError('SMTP_FAILED', `${action} failed: ${timeoutMessage(config.timeoutMs)}`)
  return new AdapterError('SMTP_FAILED', `${action} failed: ${detail}`)
}

function transportOf(
  createTransport: MailSmtpTransportFactory,
  config: MailServerConfig,
): MailSmtpTransport {
  return createTransport(buildSmtpOptions(config))
}

/**
 * The SMTP half of the node mail port (specs/mail R1/R5). Every call builds
 * its own transport from the given config and closes it before returning, so
 * account changes never leak across calls. `testSmtp` connects and
 * authenticates without sending; `send` delivers one message.
 */
export function createNodemailerMailPort(createTransport: MailSmtpTransportFactory = defaultTransportFactory): Pick<
  MailPort,
  'testSmtp' | 'send'
> {
  return {
    async testSmtp(config: MailServerConfig, signal?: AbortSignal): Promise<void> {
      const transport = transportOf(createTransport, config)
      try {
        await withAbort(signal, () => transport.close({ force: true }), () => transport.verify())
      } catch (error) {
        if (error instanceof AdapterError && error.code === 'ABORTED') throw error
        throw smtpError(error, config, 'SMTP connection test')
      } finally {
        transport.close({ force: true })
      }
    },

    async send(
      config: MailServerConfig,
      message: OutgoingMessage,
      signal?: AbortSignal,
    ): Promise<{ messageId: string }> {
      const transport = transportOf(createTransport, config)
      const payload: SmtpSendMessage = {
        from: { name: message.from.name, address: message.from.address },
        to: [...message.to],
        cc: [...message.cc],
        bcc: [...message.bcc],
        subject: message.subject,
        ...(message.text !== undefined ? { text: message.text } : {}),
        ...(message.html !== undefined ? { html: message.html } : {}),
        attachments: message.attachments.map((attachment) => ({
          filename: attachment.filename,
          path: attachment.path,
        })),
      }
      try {
        const info = await withAbort(
          signal,
          () => transport.close({ force: true }),
          () => transport.sendMail(payload),
        )
        return { messageId: String(info.messageId ?? '') }
      } catch (error) {
        if (error instanceof AdapterError && error.code === 'ABORTED') throw error
        throw smtpError(error, config, 'sending the message')
      } finally {
        transport.close({ force: true })
      }
    },
  }
}
