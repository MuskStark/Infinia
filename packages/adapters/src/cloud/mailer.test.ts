/// <reference types="node" />

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { LogFieldValue, Logger, MailMessage } from '@infinia/v2-protocol'

import { createLogMailer, createSmtpMailer } from './mailer.js'

/**
 * Mail adapters (specs/account R13, card R10.8): the SMTP mailer built over
 * an injected nodemailer transport stand-in (no network), the sender default
 * `noreply@<smtp host>` overridable with `INFINIA_CLOUD_MAIL_FROM`, the
 * `MAIL_FAILED` wrapper, and the development log mailer. No network.
 */

interface RecordedEntry {
  level: LogFieldValue
  message: string
  fields: Record<string, LogFieldValue>
}

/** A `Logger` fake that records every call, `child()` merging fields. */
function recordingLogger(fields: Record<string, LogFieldValue> = {}): { logger: Logger; entries: RecordedEntry[] } {
  const entries: RecordedEntry[] = []
  const make = (merged: Record<string, LogFieldValue>): Logger => ({
    debug: (message, extra) => entries.push({ level: 'debug', message, fields: { ...merged, ...extra } }),
    info: (message, extra) => entries.push({ level: 'info', message, fields: { ...merged, ...extra } }),
    warn: (message, extra) => entries.push({ level: 'warn', message, fields: { ...merged, ...extra } }),
    error: (message, extra) => entries.push({ level: 'error', message, fields: { ...merged, ...extra } }),
    child: (childFields) => make({ ...merged, ...childFields }),
  })
  return { logger: make(fields), entries }
}

const MESSAGE: MailMessage = {
  to: 'user@example.com',
  subject: 'Verify your address',
  text: 'Open /auth/verify?token=t1',
  html: '<p>Open /auth/verify?token=t1</p>',
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('createSmtpMailer', () => {
  it('sends from/to/subject/text/html through the transport, with the env sender', async () => {
    vi.stubEnv('INFINIA_CLOUD_MAIL_FROM', 'cloud@infinia.app')
    const createdUrls: string[] = []
    const sent: unknown[] = []
    const { logger } = recordingLogger()
    const mailer = createSmtpMailer('smtp://smtp.example.com:587', logger, (url) => {
      createdUrls.push(url)
      return { sendMail: async (input: unknown) => void sent.push(input) }
    })
    expect(mailer.configured).toBe(true)
    await mailer.send(MESSAGE)
    expect(createdUrls).toEqual(['smtp://smtp.example.com:587'])
    expect(sent).toEqual([
      {
        from: 'cloud@infinia.app',
        to: 'user@example.com',
        subject: 'Verify your address',
        text: 'Open /auth/verify?token=t1',
        html: '<p>Open /auth/verify?token=t1</p>',
      },
    ])
  })

  it('defaults the sender to noreply@<smtp host> when the env var is unset', async () => {
    vi.stubEnv('INFINIA_CLOUD_MAIL_FROM', '')
    const sent: unknown[] = []
    const { logger } = recordingLogger()
    const mailer = createSmtpMailer('smtp://smtp.example.com', logger, () => ({
      sendMail: async (input: unknown) => void sent.push(input),
    }))
    await mailer.send(MESSAGE)
    expect((sent[0] as Record<string, unknown>)['from']).toBe('noreply@smtp.example.com')
  })

  it('wraps transport failures in MAIL_FAILED with the English detail', async () => {
    const { logger } = recordingLogger()
    const mailer = createSmtpMailer('smtp://smtp.example.com', logger, () => ({
      sendMail: async () => {
        throw new Error('connection refused')
      },
    }))
    await expect(mailer.send(MESSAGE)).rejects.toMatchObject({ code: 'MAIL_FAILED' })
    await expect(mailer.send(MESSAGE)).rejects.toThrow(/connection refused/)
  })
})

describe('createLogMailer', () => {
  it('reports configured and logs the recipient, subject and body under scope mail at info', async () => {
    const { logger, entries } = recordingLogger()
    const mailer = createLogMailer(logger)
    expect(mailer.configured).toBe(true)
    await mailer.send(MESSAGE)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.level).toBe('info')
    expect(entries[0]?.fields['scope']).toBe('mail')
    expect(entries[0]?.message).toContain('user@example.com')
    expect(entries[0]?.message).toContain('Verify your address')
    expect(entries[0]?.fields['text']).toBe(MESSAGE.text)
    expect(entries[0]?.fields['html']).toBe(MESSAGE.html)
  })
})
