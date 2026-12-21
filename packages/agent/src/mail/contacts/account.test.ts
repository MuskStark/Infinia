import { describe, expect, it } from 'vitest'

import { accountServerConfig, validateAccountFields, type AccountFieldsInput } from './account.js'

/**
 * R1 field validation and the R5 config builder: required fields, the
 * trimmed lowercased `@` email, the port and timeout ranges, the blank-IMAP
 * means-unconfigured rule, the skip-cert and timeout defaults, and the
 * `MailServerConfig` shape (timeout in ms, the account email as auth user).
 */

const VALID: AccountFieldsInput = {
  displayName: ' Work ',
  email: '  USER@Example.COM ',
  smtpHost: 'smtp.example.com',
  smtpPort: 465,
  smtpSecurity: 'ssl',
}

describe('validateAccountFields (specs/mail R1)', () => {
  it('normalizes the fields and applies the defaults', () => {
    const check = validateAccountFields(VALID)
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.fields).toEqual({
      displayName: 'Work',
      email: 'user@example.com',
      smtp: {
        host: 'smtp.example.com',
        port: 465,
        security: 'ssl',
        timeoutSeconds: 30,
        skipCertVerify: false,
      },
      imap: null,
    })
  })

  it('rejects each required field with its path', () => {
    for (const field of ['displayName', 'email', 'smtpHost'] as const) {
      const check = validateAccountFields({ ...VALID, [field]: '   ' })
      expect(check.ok).toBe(false)
      if (check.ok) continue
      expect(check.problem.field).toBe(field)
      expect(check.problem.code).toBe('FIELD_REQUIRED')
    }
  })

  it('rejects an email without @', () => {
    const check = validateAccountFields({ ...VALID, email: 'not-an-address' })
    expect(check).toEqual({
      ok: false,
      problem: { field: 'email', code: 'INVALID_EMAIL', message: "'email' must contain '@'" },
    })
  })

  it('rejects out-of-range ports and timeouts with the field path', () => {
    expect(validateAccountFields({ ...VALID, smtpPort: 0 }).ok).toBe(false)
    expect(validateAccountFields({ ...VALID, smtpPort: 65536 }).ok).toBe(false)
    expect(validateAccountFields({ ...VALID, smtpPort: 1.5 }).ok).toBe(false)
    const timeout = validateAccountFields({ ...VALID, smtpTimeoutSeconds: 4 })
    expect(timeout.ok).toBe(false)
    if (!timeout.ok) expect(timeout.problem.field).toBe('smtpTimeoutSeconds')
    expect(validateAccountFields({ ...VALID, smtpTimeoutSeconds: 601 }).ok).toBe(false)
    expect(validateAccountFields({ ...VALID, smtpTimeoutSeconds: 5 }).ok).toBe(true)
    expect(validateAccountFields({ ...VALID, smtpTimeoutSeconds: 600 }).ok).toBe(true)
  })

  it('rejects an unknown security value', () => {
    const check = validateAccountFields({ ...VALID, smtpSecurity: 'imaps' as 'ssl' })
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.problem.field).toBe('smtpSecurity')
  })

  it('treats a blank IMAP host as unconfigured even with the other IMAP fields', () => {
    const check = validateAccountFields({ ...VALID, imapHost: '  ', imapPort: 993, imapSecurity: 'ssl' })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.fields.imap).toBeNull()
  })

  it('validates a configured IMAP card and defaults its skip-cert flag', () => {
    expect(validateAccountFields({ ...VALID, imapHost: 'imap.example.com' }).ok).toBe(false)
    const check = validateAccountFields({ ...VALID, imapHost: ' imap.example.com ', imapPort: 993 })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.fields.imap).toEqual({
      host: 'imap.example.com',
      port: 993,
      security: 'ssl',
      timeoutSeconds: 30,
      skipCertVerify: false,
    })
  })

  it('honours explicit skip-cert flags and timeout', () => {
    const check = validateAccountFields({
      ...VALID,
      smtpTimeoutSeconds: 120,
      smtpSkipCertVerify: true,
      imapHost: 'imap.example.com',
      imapPort: 143,
      imapSecurity: 'starttls',
      imapSkipCertVerify: true,
    })
    expect(check.ok).toBe(true)
    if (!check.ok) return
    expect(check.fields.smtp).toEqual({
      host: 'smtp.example.com',
      port: 465,
      security: 'ssl',
      timeoutSeconds: 120,
      skipCertVerify: true,
    })
    expect(check.fields.imap).toEqual({
      host: 'imap.example.com',
      port: 143,
      security: 'starttls',
      timeoutSeconds: 120,
      skipCertVerify: true,
    })
  })
})

describe('accountServerConfig (specs/mail R5)', () => {
  it('builds the transport config: ms timeout, the email as user, the password passed through', () => {
    const check = validateAccountFields({ ...VALID, smtpTimeoutSeconds: 45 })
    if (!check.ok) throw new Error('expected a valid account')
    expect(accountServerConfig(check.fields.smtp, check.fields.email, 'pass-word')).toEqual({
      host: 'smtp.example.com',
      port: 465,
      security: 'ssl',
      timeoutMs: 45_000,
      skipCertVerify: false,
      auth: { user: 'user@example.com', pass: 'pass-word' },
    })
  })
})
