import { describe, expect, it } from 'vitest'

import { createEmailAccountModule } from './email-account-module.js'
import { createEmailContactsModule } from './email-contacts-module.js'
import type { AccountsDocument, SendsDocument } from './email-documents.js'
import { createEmailImportModule } from './email-import-module.js'
import { MAIL_ACCOUNTS_KEY, MAIL_ARCHIVE_KEY, MAIL_CONTACTS_KEY, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY } from './email-store.js'
import { jsonDocument } from './email-tool-def.js'
import type { SendTaskRecord } from './email-types.js'
import {
  accountArgs,
  closeHarness,
  errorPayload,
  harness,
  rawListTools,
  textAt,
  type EmailTestHarness,
} from './email-modules-test-support.js'

/**
 * The accounts card over the hosted server (specs/mail E13, E14, E20, R2–R5):
 * the E20 visibility matrix across all three contacts-card modules, the
 * write-only password with the single default (E13/R2/R3), the open-send
 * delete guard and the R4 cascade, and the connection tests' redaction,
 * locked-secret and unconfigured-IMAP answers (R5).
 */

const APP_ONLY_TOOLS = [
  'account_save',
  'account_delete',
  'account_set_default',
  'contact_save',
  'contact_delete',
  'tags_list',
  'tag_save',
  'tag_delete',
  'tags_assign',
  'contacts_import_preview',
  'contacts_import_commit',
]

const MODEL_TOOLS = ['account_list', 'account_test_smtp', 'account_test_imap', 'contacts_query']

const READ_TOOLS = ['account_list', 'contacts_query', 'tags_list', 'contacts_import_preview']

async function accountHarness(): Promise<EmailTestHarness> {
  return await harness([
    createEmailAccountModule(),
    createEmailContactsModule(),
    createEmailImportModule(),
  ])
}

async function saveAccount(host: EmailTestHarness, overrides: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return await host.call('account_save', accountArgs(overrides))
}

describe('E20: the contacts-card tools on the model surface (R30/R31)', () => {
  it('marks the app-only tools with visibility ["app"] and the read tools with readOnlyHint', async () => {
    const host = await accountHarness()
    const tools = await rawListTools(host.client)
    const byName = new Map(tools.map((tool) => [String(tool['name']), tool]))
    expect([...byName.keys()].sort()).toEqual(
      [
        'account_list',
        'account_save',
        'account_delete',
        'account_set_default',
        'account_test_smtp',
        'account_test_imap',
        'contacts_query',
        'contact_save',
        'contact_delete',
        'tags_list',
        'tag_save',
        'tag_delete',
        'tags_assign',
        'contacts_import_preview',
        'contacts_import_commit',
      ].sort(),
    )
    for (const name of APP_ONLY_TOOLS) {
      const meta = byName.get(name)?.['_meta'] as { ui: { visibility?: string[] } }
      expect(meta?.ui?.visibility).toEqual(['app'])
    }
    for (const name of MODEL_TOOLS) {
      const meta = byName.get(name)?.['_meta'] as { ui?: { visibility?: string[] } }
      expect(meta?.ui?.visibility).toBeUndefined()
    }
    for (const name of READ_TOOLS) {
      expect(byName.get(name)?.['annotations']).toEqual({ readOnlyHint: true })
    }
    for (const name of ['account_test_smtp', 'account_test_imap', 'account_save', 'account_delete']) {
      expect(byName.get(name)?.['annotations']).toEqual({})
    }
    await closeHarness(host)
  })
})

describe('E13/R2/R3: the write-only password and the single default', () => {
  it('stores only the sealed password; list answers carry neither plain nor sealed text', async () => {
    const host = await accountHarness()
    const saved = await saveAccount(host)
    expect(saved['isError']).toBeUndefined()
    expect(JSON.stringify(saved)).not.toContain('hunter2')
    expect(JSON.stringify(saved)).not.toContain('sealed:')
    expect(saved['structuredContent']).toMatchObject({
      id: 1,
      displayName: 'Work',
      email: 'user@example.com',
      passwordConfigured: true,
      isDefault: true,
    })
    const stored = (await host.store.get(MAIL_ACCOUNTS_KEY)) as AccountsDocument
    expect(stored).toHaveLength(1)
    expect(stored[0]?.passwordSealed).toBe(`sealed:${Buffer.from('hunter2', 'utf-8').toString('base64')}`)
    const list = await host.call('account_list')
    expect(JSON.stringify(list)).not.toContain('hunter2')
    expect(JSON.stringify(list)).not.toContain('sealed:')
    await closeHarness(host)
  })

  it('keeps the sealed value on a blank-password update and reseals only a new one', async () => {
    const host = await accountHarness()
    await saveAccount(host)
    const original = ((await host.store.get(MAIL_ACCOUNTS_KEY)) as AccountsDocument)[0]?.passwordSealed
    await saveAccount(host, { id: 1, displayName: 'Renamed', password: '' })
    const afterBlank = ((await host.store.get(MAIL_ACCOUNTS_KEY)) as AccountsDocument)[0]
    expect(afterBlank?.passwordSealed).toBe(original)
    expect(afterBlank?.displayName).toBe('Renamed')
    await saveAccount(host, { id: 1, password: 'hunter3' })
    const afterNew = ((await host.store.get(MAIL_ACCOUNTS_KEY)) as AccountsDocument)[0]
    expect(afterNew?.passwordSealed).not.toBe(original)
    await closeHarness(host)
  })

  it('refuses a new account without a password and an update of an unknown id', async () => {
    const host = await accountHarness()
    const noPassword = await host.call('account_save', accountArgs({ password: '' }))
    expect(errorPayload(noPassword).code).toBe('INVALID_ARGUMENTS')
    const unknown = await saveAccount(host, { id: 99 })
    expect(errorPayload(unknown).code).toBe('ACCOUNT_NOT_FOUND')
    await closeHarness(host)
  })

  it('keeps exactly one default: first account default, explicit default clears the others', async () => {
    const host = await accountHarness()
    await saveAccount(host, { email: 'one@example.com' })
    await saveAccount(host, { email: 'two@example.com' })
    expect(((await host.call('account_list'))['structuredContent'] as { accounts: AccountViewLike[] }).accounts.map((account) => account.isDefault)).toEqual([
      true,
      false,
    ])
    await saveAccount(host, { id: 2, displayName: 'Work', email: 'two@example.com', default: true })
    const list = (await host.call('account_list'))['structuredContent'] as { accounts: AccountViewLike[] }
    expect(list.accounts.filter((account) => account.isDefault).map((account) => account.id)).toEqual([2])
    const viaTool = await host.call('account_set_default', { id: 1 })
    expect(viaTool['isError']).toBeUndefined()
    const after = (await host.call('account_list'))['structuredContent'] as { accounts: AccountViewLike[] }
    expect(after.accounts.filter((account) => account.isDefault).map((account) => account.id)).toEqual([1])
    await closeHarness(host)
  })
})

interface AccountViewLike {
  id: number
  isDefault: boolean
  passwordConfigured: boolean
}

describe('E14/R4: the open-send guard and the delete cascade', () => {
  async function seedTwoAccounts(host: EmailTestHarness): Promise<void> {
    await saveAccount(host, { email: 'one@example.com' })
    await saveAccount(host, { email: 'two@example.com' })
    await host.call('account_set_default', { id: 1 })
  }

  async function seedSends(host: EmailTestHarness, tasks: SendTaskRecord[]): Promise<void> {
    await host.store.set(MAIL_SENDS_KEY, jsonDocument(tasks))
  }

  function task(overrides: Partial<SendTaskRecord>): SendTaskRecord {
    return {
      confirmationId: 'c',
      accountId: 1,
      mode: 'single',
      status: 'SENDING',
      expiresAt: 5_000_000,
      updatedAt: 0,
      sentCount: 0,
      totalCount: 1,
      messages: [],
      finishedAt: null,
      ...overrides,
    }
  }

  it('refuses an account with a SENDING or unexpired PENDING send; a rejected one does not block', async () => {
    const host = await accountHarness()
    await seedTwoAccounts(host)
    await seedSends(host, [task({ confirmationId: 'c1' })])
    const sending = await host.call('account_delete', { id: 1 })
    expect(sending['isError']).toBe(true)
    expect(errorPayload(sending).code).toBe('ACCOUNT_HAS_OPEN_SEND')
    await seedSends(host, [task({ confirmationId: 'c1', status: 'PENDING', expiresAt: 1_100_000 })])
    const pending = await host.call('account_delete', { id: 1 })
    expect(errorPayload(pending).code).toBe('ACCOUNT_HAS_OPEN_SEND')
    await seedSends(host, [task({ confirmationId: 'c1', status: 'REJECTED' })])
    const rejected = await host.call('account_delete', { id: 1 })
    expect(rejected['isError']).toBeUndefined()
    await closeHarness(host)
  })

  it('lets an expired PENDING through and promotes the lowest id when the default goes away', async () => {
    const host = await accountHarness()
    await seedTwoAccounts(host)
    await seedSends(host, [task({ confirmationId: 'c1', status: 'PENDING', expiresAt: 900_000 })])
    const deleted = await host.call('account_delete', { id: 1 })
    expect(deleted['isError']).toBeUndefined()
    const list = (await host.call('account_list'))['structuredContent'] as { accounts: AccountViewLike[] }
    expect(list.accounts.map((account) => [account.id, account.isDefault])).toEqual([[2, true]])
    await closeHarness(host)
  })

  it('removes the account rows everywhere and best-effort deletes only its .eml files', async () => {
    const host = await accountHarness()
    await seedTwoAccounts(host)
    await host.fs.writeFile('/', 'out/account-1/folder-ab/m1.eml', 'eml-one')
    await host.fs.writeFile('/', 'out/account-2/folder-cd/m2.eml', 'eml-two')
    await host.store.set(MAIL_SENDS_KEY, [
      task({ confirmationId: 'keep', accountId: 2, status: 'COMPLETED', finishedAt: 1 }),
      task({ confirmationId: 'drop', accountId: 1, status: 'FAILED', finishedAt: 1 }),
    ])
    await host.store.set(MAIL_SENT_LOG_KEY, [
      { id: 1, confirmationId: 'keep', accountEmail: 'two@example.com', recipients: { to: [], cc: [], bcc: [] }, subject: '', attachments: [], status: 'SUCCESS', errorMessage: null, sentAt: 1 },
      { id: 2, confirmationId: 'drop', accountEmail: 'one@example.com', recipients: { to: [], cc: [], bcc: [] }, subject: '', attachments: [], status: 'FAILED', errorMessage: null, sentAt: 2 },
    ])
    await host.store.set(MAIL_ARCHIVE_KEY, [
      { id: 1, accountId: 1, accountEmail: 'one@example.com', folder: 'INBOX', uid: '1', subject: null, from: null, recipients: { to: [], cc: [], bcc: [] }, sentAt: null, receivedAt: null, hasAttachment: false, bodyPreview: '', emlPath: '/out/account-1/folder-ab/m1.eml', archivedAt: 1 },
      { id: 2, accountId: 2, accountEmail: 'two@example.com', folder: 'INBOX', uid: '2', subject: null, from: null, recipients: { to: [], cc: [], bcc: [] }, sentAt: null, receivedAt: null, hasAttachment: false, bodyPreview: '', emlPath: '/out/account-2/folder-cd/m2.eml', archivedAt: 2 },
    ])
    const deleted = await host.call('account_delete', { id: 1 })
    expect(deleted['isError']).toBeUndefined()
    expect(((await host.store.get(MAIL_SENDS_KEY)) as SendsDocument).map((entry) => entry.confirmationId)).toEqual(['keep'])
    const logs = (await host.store.get(MAIL_SENT_LOG_KEY)) as { accountEmail: string }[]
    expect(logs.map((log) => log.accountEmail)).toEqual(['two@example.com'])
    const archive = (await host.store.get(MAIL_ARCHIVE_KEY)) as { accountId: number }[]
    expect(archive.map((record) => record.accountId)).toEqual([2])
    expect(await host.fs.stat('/', 'out/account-1/folder-ab/m1.eml')).toBeNull()
    expect(await host.fs.stat('/', 'out/account-2/folder-cd/m2.eml')).not.toBeNull()
    await closeHarness(host)
  })
})

describe('R5: the connection tests', () => {
  it('tests SMTP with the account config and redacts the password from failures', async () => {
    const host = await accountHarness()
    await saveAccount(host)
    const ok = await host.call('account_test_smtp', { accountId: 1 })
    expect(ok['isError']).toBeUndefined()
    expect(host.mail.smtpTests[0]).toMatchObject({
      host: 'smtp.example.com',
      port: 465,
      security: 'ssl',
      timeoutMs: 30_000,
      skipCertVerify: false,
      auth: { user: 'user@example.com', pass: 'hunter2' },
    })
    host.mail.failSmtp = new Error('login failed: 535 for password "hunter2"')
    const failed = await host.call('account_test_smtp', { accountId: 1 })
    expect(failed['isError']).toBe(true)
    expect(errorPayload(failed)).toEqual({
      code: 'CONNECTION_FAILED',
      message: 'SMTP connection test failed: login failed: 535 for password "<redacted>"',
    })
    expect(JSON.stringify(failed)).not.toContain('hunter2')
    await closeHarness(host)
  })

  it('answers IMAP_NOT_CONFIGURED without touching the port, and SECRET_LOCKED when sealed cannot open', async () => {
    const host = await accountHarness()
    await saveAccount(host, { email: 'plain@example.com' })
    const notConfigured = await host.call('account_test_imap', { accountId: 1 })
    expect(errorPayload(notConfigured)).toEqual({
      code: 'IMAP_NOT_CONFIGURED',
      message: 'IMAP is not configured for account: 1',
    })
    expect(host.mail.imapTests).toHaveLength(0)
    host.secrets.failOpen = true
    const locked = await host.call('account_test_smtp', { accountId: 1 })
    expect(errorPayload(locked).code).toBe('SECRET_LOCKED')
    await closeHarness(host)
  })

  it('tests a configured IMAP card with its fields', async () => {
    const host = await accountHarness()
    await saveAccount(host, { imapHost: 'imap.example.com', imapPort: 993, imapSecurity: 'ssl' })
    const ok = await host.call('account_test_imap', { accountId: 1 })
    expect(ok['isError']).toBeUndefined()
    expect(host.mail.imapTests[0]).toMatchObject({ host: 'imap.example.com', port: 993, timeoutMs: 30_000 })
    await closeHarness(host)
  })

  it('answers ACCOUNT_NOT_FOUND for an unknown account id', async () => {
    const host = await accountHarness()
    const missing = await host.call('account_test_smtp', { accountId: 7 })
    expect(errorPayload(missing).code).toBe('ACCOUNT_NOT_FOUND')
    expect(textAt(missing)).toBe('ACCOUNT_NOT_FOUND: Email account not found: 7')
    await closeHarness(host)
  })
})

describe('account_save validation (R1)', () => {
  it('answers INVALID_ARGUMENTS with the failing field path', async () => {
    const host = await accountHarness()
    const badPort = await saveAccount(host, { smtpPort: 0 })
    expect(errorPayload(badPort)).toMatchObject({ code: 'INVALID_ARGUMENTS' })
    expect((badPort['structuredContent'] as { error: { details?: { path?: string } } }).error.details?.path).toBe('smtpPort')
    const badEmail = await saveAccount(host, { email: 'no-at-sign' })
    expect((badEmail['structuredContent'] as { error: { details?: { path?: string } } }).error.details?.path).toBe('email')
    expect(await host.store.get(MAIL_CONTACTS_KEY)).toBeNull()
    await closeHarness(host)
  })

  it('accepts an id spelled as a decimal string, the way the App keeps ids (real-host regression)', async () => {
    const host = await accountHarness()
    await saveAccount(host)
    const answered = await host.call('account_test_smtp', { accountId: '1' })
    expect(JSON.stringify(answered)).toContain('"ok":true')
    await closeHarness(host)
  })
})
