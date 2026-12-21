import { describe, expect, it, vi } from 'vitest'
import type { MailServerConfig, OutgoingMessage } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import { buildSmtpOptions, createNodemailerMailPort, type BuiltSmtpOptions, type SmtpSendMessage, type MailSmtpTransport } from './smtp.js'

/**
 * The nodemailer SMTP half of the mail port (specs/mail R1/R5): the option
 * mapping is checked against the factory's received options, and every call
 * runs against an injected transport — never the network. Examples: the
 * security mapping (R1), the redaction and timeout wording (R5), the abort
 * closing the transport.
 */

function config(overrides?: Partial<MailServerConfig>): MailServerConfig {
  return {
    host: 'smtp.example.com',
    port: 465,
    security: 'ssl',
    timeoutMs: 30_000,
    skipCertVerify: false,
    auth: { user: 'alice@example.com', pass: 's3cr3t!' },
    ...overrides,
  }
}

function message(overrides?: Partial<OutgoingMessage>): OutgoingMessage {
  return {
    from: { name: 'Alice', address: 'alice@example.com' },
    to: ['bob@example.com'],
    cc: ['carol@example.com'],
    bcc: [],
    subject: 'Hello',
    text: 'plain body',
    html: '<p>body</p>',
    attachments: [{ filename: 'a.txt', path: '/tmp/a.txt' }],
    ...overrides,
  }
}

interface RecordedTransport extends MailSmtpTransport {
  sentMessage?: SmtpSendMessage
  calls: { verify: number; send: number; close: number }
  rejectVerify?: Error
  rejectSend?: Error
  hangSend?: { resolve: () => void }
}

function fakeTransport(overrides?: Partial<RecordedTransport>): RecordedTransport {
  const calls = { verify: 0, send: 0, close: 0 }
  return {
    calls,
    ...overrides,
    async verify() {
      calls.verify += 1
      if (overrides?.rejectVerify !== undefined) throw overrides.rejectVerify
      return true
    },
    async sendMail(input) {
      calls.send += 1
      ;(this as RecordedTransport).sentMessage = input
      if (overrides?.hangSend !== undefined) {
        await new Promise<void>((resolve) => {
          overrides.hangSend!.resolve = resolve
        })
      }
      if (overrides?.rejectSend !== undefined) throw overrides.rejectSend
      return { messageId: '<msg-1@example.com>' }
    },
    close() {
      calls.close += 1
    },
  }
}

describe('buildSmtpOptions (specs/mail R1)', () => {
  it('maps ssl to secure: true', () => {
    const options = buildSmtpOptions(config({ security: 'ssl', port: 465, skipCertVerify: false }))
    expect(options.secure).toBe(true)
    expect(options.requireTLS).toBeUndefined()
    expect(options.ignoreTLS).toBeUndefined()
  })

  it('maps starttls to secure: false with requireTLS: true', () => {
    const options = buildSmtpOptions(config({ security: 'starttls', port: 587 }))
    expect(options.secure).toBe(false)
    expect(options.requireTLS).toBe(true)
    expect(options.ignoreTLS).toBeUndefined()
  })

  it('maps plain to secure: false with ignoreTLS: true', () => {
    const options = buildSmtpOptions(config({ security: 'plain', port: 25 }))
    expect(options.secure).toBe(false)
    expect(options.requireTLS).toBeUndefined()
    expect(options.ignoreTLS).toBe(true)
  })

  it('applies the timeout to connection, greeting and socket, and the auth', () => {
    const options = buildSmtpOptions(config({ timeoutMs: 45_000 }))
    expect(options.connectionTimeout).toBe(45_000)
    expect(options.greetingTimeout).toBe(45_000)
    expect(options.socketTimeout).toBe(45_000)
    expect(options.auth).toEqual({ user: 'alice@example.com', pass: 's3cr3t!' })
    expect(options.host).toBe('smtp.example.com')
    expect(options.port).toBe(465)
  })

  it('verifies certificates by default and drops both checks on skipCertVerify', () => {
    const strict = buildSmtpOptions(config({ skipCertVerify: false }))
    expect(strict.tls?.rejectUnauthorized).toBe(true)
    expect(strict.tls?.checkServerIdentity).toBeUndefined()
    const skipped = buildSmtpOptions(config({ skipCertVerify: true }))
    expect(skipped.tls?.rejectUnauthorized).toBe(false)
    expect(typeof skipped.tls?.checkServerIdentity).toBe('function')
  })
})

describe('createNodemailerMailPort (specs/mail R5)', () => {
  it('tests SMTP with a verify call only', async () => {
    const transport = fakeTransport()
    const port = createNodemailerMailPort(() => transport)
    await port.testSmtp(config())
    expect(transport.calls.verify).toBe(1)
    expect(transport.calls.send).toBe(0)
    expect(transport.calls.close).toBe(1)
  })

  it('sends with the from object, recipients, bodies and attachments', async () => {
    const transport = fakeTransport()
    const port = createNodemailerMailPort(() => transport)
    const result = await port.send(config(), message())
    expect(result).toEqual({ messageId: '<msg-1@example.com>' })
    expect(transport.calls.send).toBe(1)
    const sent = transport.sentMessage
    expect(sent?.from).toEqual({ name: 'Alice', address: 'alice@example.com' })
    expect(sent?.to).toEqual(['bob@example.com'])
    expect(sent?.cc).toEqual(['carol@example.com'])
    expect(sent?.bcc).toEqual([])
    expect(sent?.subject).toBe('Hello')
    expect(sent?.text).toBe('plain body')
    expect(sent?.html).toBe('<p>body</p>')
    expect(sent?.attachments).toEqual([{ filename: 'a.txt', path: '/tmp/a.txt' }])
    expect(transport.calls.close).toBe(1)
  })

  it('redacts the password from a failing send', async () => {
    const transport = fakeTransport({
      rejectSend: new Error('535 authentication failed for s3cr3t! bad password'),
    })
    const port = createNodemailerMailPort(() => transport)
    const error = await port.send(config(), message()).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AdapterError)
    expect((error as AdapterError).code).toBe('SMTP_FAILED')
    expect((error as AdapterError).message).not.toContain('s3cr3t!')
    expect((error as AdapterError).message).toContain('<redacted>')
  })

  it('redacts the password from a failing connection test', async () => {
    const transport = fakeTransport({ rejectVerify: new Error('login failed with s3cr3t!') })
    const port = createNodemailerMailPort(() => transport)
    const error = await port.testSmtp(config()).catch((caught: unknown) => caught)
    expect((error as AdapterError).message).toContain('<redacted>')
    expect((error as AdapterError).message).not.toContain('s3cr3t!')
  })

  it('turns a timeout in the cause chain into the actionable wording', async () => {
    const timeout = Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' })
    const transport = fakeTransport({ rejectVerify: timeout })
    const port = createNodemailerMailPort(() => transport)
    const error = await port.testSmtp(config({ timeoutMs: 30_000 })).catch((caught: unknown) => caught)
    expect((error as AdapterError).message).toContain('SMTP server did not respond within 30s')
    expect((error as AdapterError).message).toContain('raise the account')
  })

  it('aborts a hanging send: closes the transport and rejects ABORTED', async () => {
    const transport = fakeTransport({ hangSend: { resolve: () => {} } })
    const port = createNodemailerMailPort(() => transport)
    const controller = new AbortController()
    const pending = port.send(config(), message(), controller.signal)
    // Let sendMail start hanging before the abort fires.
    await Promise.resolve()
    controller.abort()
    const error = await pending.catch((caught: unknown) => caught)
    expect((error as AdapterError).code).toBe('ABORTED')
    expect(transport.calls.close).toBeGreaterThanOrEqual(1)
  })

  it('rejects an already-aborted signal before touching the transport', async () => {
    const transport = fakeTransport()
    const port = createNodemailerMailPort(() => transport)
    const controller = new AbortController()
    controller.abort()
    await expect(port.testSmtp(config(), controller.signal)).rejects.toMatchObject({ code: 'ABORTED' })
    expect(transport.calls.verify).toBe(0)
  })

  it('builds one transport per call and closes it after success', async () => {
    const transports: RecordedTransport[] = []
    const port = createNodemailerMailPort(() => {
      const transport = fakeTransport()
      transports.push(transport)
      return transport
    })
    await port.send(config(), message())
    await port.send(config(), message())
    expect(transports.length).toBe(2)
    for (const transport of transports) expect(transport.calls.close).toBe(1)
  })

  it('rejects a send failure with an Error carrying SMTP_FAILED and keeps the detail', async () => {
    const transport = fakeTransport({ rejectSend: new Error('relay denied') })
    const port = createNodemailerMailPort(() => transport)
    const error = await port.send(config(), message()).catch((caught: unknown) => caught)
    expect((error as AdapterError).message).toContain('relay denied')
  })
})

describe('transport factory wiring', () => {
  it('hands the built options to the factory', async () => {
    const factory = vi.fn((options: BuiltSmtpOptions) => fakeTransport())
    const port = createNodemailerMailPort(factory)
    await port.testSmtp(config({ security: 'starttls' }))
    expect(factory).toHaveBeenCalledTimes(1)
    const options = factory.mock.calls[0]?.[0]
    expect(options?.requireTLS).toBe(true)
    expect(options?.host).toBe('smtp.example.com')
  })
})
