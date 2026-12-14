/// <reference types="node" />

import nodemailer from 'nodemailer'

import type { Logger, MailMessage, Mailer } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Mail adapters (specs/account R13, card R10.8): the SMTP mailer built on
 * nodemailer (used when the cloud service is started with
 * `--mail smtp://…`) and the development log mailer (`--mail log`), which
 * writes every message into the log instead of sending. Server-side error
 * reporting only — message texts themselves come from the caller.
 */

/** The message handed to the transport: sender plus the port's `MailMessage`. */
export interface SmtpMailInput {
  from: string
  to: string
  subject: string
  text: string
  html: string
}

/**
 * The slice of a nodemailer transport the mailer needs. The real factory
 * builds one from the URL with `nodemailer.createTransport`; tests inject a
 * stand-in and never touch the network.
 */
export interface SmtpTransport {
  sendMail(input: SmtpMailInput): Promise<unknown>
}

/** Builds the transport for a configured `smtp://` / `smtps://` URL. */
export type SmtpTransportFactory = (url: string) => SmtpTransport

const defaultTransportFactory: SmtpTransportFactory = (url) => nodemailer.createTransport(url)

/**
 * Parses and checks the mail URL, answering the SMTP host for the sender
 * default. `smtp://` means plaintext / STARTTLS and `smtps://` implicit TLS
 * — nodemailer reads the scheme itself — so only the scheme is checked here.
 */
function smtpHost(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new AdapterError('MAIL_FAILED', `mail URL is not a valid URL: '${url}'`)
  }
  if ((parsed.protocol !== 'smtp:' && parsed.protocol !== 'smtps:') || parsed.hostname === '') {
    throw new AdapterError('MAIL_FAILED', `mail URL must be smtp://[user:pass@]host[:port] or smtps://…, got '${url}'`)
  }
  return parsed.hostname
}

/** The configured sender, else the `noreply@<smtp host>` default (R13). */
function fromAddress(host: string): string {
  const configured = process.env['INFINIA_CLOUD_MAIL_FROM']?.trim()
  return configured !== undefined && configured !== '' ? configured : `noreply@${host}`
}

/**
 * The SMTP `Mailer` for a `smtp://` or `smtps://` URL (R13). The transport
 * factory is injectable for tests; production callers omit it. A failing
 * send surfaces as `AdapterError('MAIL_FAILED', …)` with the transport's
 * English detail — the SMTP conversation is developer-facing.
 */
export function createSmtpMailer(url: string, logger: Logger, createTransport: SmtpTransportFactory = defaultTransportFactory): Mailer {
  const host = smtpHost(url)
  const transport = createTransport(url)
  return {
    configured: true,
    async send(message: MailMessage): Promise<void> {
      const input: SmtpMailInput = {
        from: fromAddress(host),
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      }
      try {
        await transport.sendMail(input)
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        // The SMTP conversation is developer-facing: one warn line, then the
        // coded error the service maps onto its HTTP failure.
        logger.warn(`smtp mail send failed: ${detail}`, { to: message.to })
        throw new AdapterError('MAIL_FAILED', `sending mail to '${message.to}' failed: ${detail}`)
      }
    },
  }
}

/**
 * The development log mailer (R13 `--mail log`): reports as configured (the
 * service may enable verification flows against it) and writes each message
 * — recipient, subject, text and html bodies — into the log under the
 * `mail` scope at info level instead of delivering anything.
 */
export function createLogMailer(logger: Logger): Mailer {
  const mail = logger.child({ scope: 'mail' })
  return {
    configured: true,
    async send(message: MailMessage): Promise<void> {
      mail.info(`mail to ${message.to}: ${message.subject}`, {
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      })
    },
  }
}
