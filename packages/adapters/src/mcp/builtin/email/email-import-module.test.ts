import { describe, expect, it } from 'vitest'

import { createEmailImportModule } from './email-import-module.js'
import type { ContactsDocument, TagsDocument } from './email-documents.js'
import { MAIL_CONTACTS_KEY, MAIL_TAGS_KEY } from './email-store.js'
import { jsonDocument } from './email-tool-def.js'
import type { ContactRecord, TagRecord } from './email-types.js'
import { FakeStorePort, type JsonValue } from '@infinia/v2-protocol'
import { closeHarness, errorPayload, harness, type EmailTestHarness } from './email-modules-test-support.js'

/**
 * The contact-import card over the hosted server (specs/mail R16, E11, E12):
 * path addressing through `rootFor`, preview writes nothing, commit applies
 * tags-then-contacts atomically and restores the tags document when the
 * contacts write fails, preview/commit symmetry, and the
 * `EMAIL_COLUMN_MISSING` abort on both tools.
 */

const CSV = 'E-mail,Name,Tags,Notes\nalice@x.com,Alice,Marketing|VIP,Big client\n\nnot-an-email,Bad,,\ncarol@x.com,Carol,Sales,\n'

async function importHarness(store: FakeStorePort = new FakeStorePort()): Promise<EmailTestHarness> {
  return await harness([createEmailImportModule()], { store, resolveWorkspaceRoot: async () => '/ws' })
}

async function writeCsv(host: EmailTestHarness, content: string, path = 'tmp/contacts.csv'): Promise<string> {
  await host.fs.writeBytes('/', path, new TextEncoder().encode(content))
  return `/${path}`
}

interface PreviewPayload {
  rowsTotal: number
  rowsValid: number
  created: number
  merged: number
  skipped: number
  createdTags: string[]
  errors: { row: number; message: string }[]
}

interface CommitPayload {
  created: number
  merged: number
  skipped: number
  tagsCreated: number
  tagsAssigned: number
  errors: { row: number; message: string }[]
}

function payloadOf(result: Record<string, unknown>): PreviewPayload {
  return result['structuredContent'] as PreviewPayload
}

function commitPayloadOf(result: Record<string, unknown>): CommitPayload {
  return result['structuredContent'] as CommitPayload
}

/** A store whose `mail.contacts` writes fail (the R16 contacts-write failure). */
class ContactsWriteFailingStore extends FakeStorePort {
  async set(key: string, value: JsonValue): Promise<void> {
    if (key === MAIL_CONTACTS_KEY) throw new Error('disk full')
    await super.set(key, value)
  }
}

describe('path addressing (specs/excel R1 修订 via rootFor)', () => {
  it('answers WORKSPACE_UNAVAILABLE for a relative path with no session workspace', async () => {
    const host = await harness([createEmailImportModule()])
    const failed = await host.call('contacts_import_preview', { sourceFile: 'contacts.csv' })
    expect(failed['isError']).toBe(true)
    expect(errorPayload(failed).code).toBe('WORKSPACE_UNAVAILABLE')
    await closeHarness(host)
  })

  it('answers FILE_NOT_FOUND for a missing file', async () => {
    const host = await importHarness()
    const failed = await host.call('contacts_import_preview', { sourceFile: '/tmp/gone.csv' })
    expect(errorPayload(failed).code).toBe('FILE_NOT_FOUND')
    await closeHarness(host)
  })
})

describe('E11: the missing email column aborts preview and commit', () => {
  it('answers EMAIL_COLUMN_MISSING on both tools with the alias hint', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, 'Name,Notes\nAlice,hi\n')
    for (const tool of ['contacts_import_preview', 'contacts_import_commit']) {
      const failed = await host.call(tool, { sourceFile })
      expect(errorPayload(failed).code).toBe('EMAIL_COLUMN_MISSING')
      expect(errorPayload(failed).message).toContain('Missing an email column')
    }
    await closeHarness(host)
  })
})

describe('R16: preview writes nothing, commit applies atomically', () => {
  it('previews the plan without touching the store', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, CSV)
    const preview = payloadOf(await host.call('contacts_import_preview', { sourceFile }))
    expect(preview).toEqual({
      rowsTotal: 3,
      rowsValid: 2,
      created: 2,
      merged: 0,
      skipped: 0,
      createdTags: ['Marketing', 'VIP', 'Sales'],
      errors: [{ row: 4, message: 'Invalid email address: not-an-email' }],
    })
    expect(await host.store.get(MAIL_TAGS_KEY)).toBeNull()
    expect(await host.store.get(MAIL_CONTACTS_KEY)).toBeNull()
    await closeHarness(host)
  })

  it('commits the plan: tags document first-class contacts with real ids and counts', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, CSV)
    const commit = commitPayloadOf(await host.call('contacts_import_commit', { sourceFile }))
    expect(commit).toEqual({
      created: 2,
      merged: 0,
      skipped: 0,
      tagsCreated: 3,
      tagsAssigned: 3,
      errors: [{ row: 4, message: 'Invalid email address: not-an-email' }],
    })
    const tags = (await host.store.get(MAIL_TAGS_KEY)) as TagsDocument
    expect(tags.map((tag) => tag.name)).toEqual(['Marketing', 'VIP', 'Sales'])
    const contacts = (await host.store.get(MAIL_CONTACTS_KEY)) as ContactsDocument
    expect(contacts.map((contact) => [contact.email, contact.tagIds])).toEqual([
      ['alice@x.com', [1, 2]],
      ['carol@x.com', [3]],
    ])
    await closeHarness(host)
  })

  it('is symmetric: preview and commit of the same file answer the same counts', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, CSV)
    const preview = payloadOf(await host.call('contacts_import_preview', { sourceFile }))
    const commit = commitPayloadOf(await host.call('contacts_import_commit', { sourceFile }))
    expect(preview.created).toBe(commit.created)
    expect(preview.merged).toBe(commit.merged)
    expect(preview.skipped).toBe(commit.skipped)
    expect(preview.createdTags).toEqual(['Marketing', 'VIP', 'Sales'])
    await closeHarness(host)
  })

  it('re-importing the same file under merge creates nothing new (E12)', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, CSV)
    await host.call('contacts_import_commit', { sourceFile })
    const second = commitPayloadOf(await host.call('contacts_import_commit', { sourceFile }))
    expect(second.created).toBe(0)
    expect(second.tagsCreated).toBe(0)
    expect(second.tagsAssigned).toBe(0)
    expect(second.merged).toBe(2)
    const contacts = (await host.store.get(MAIL_CONTACTS_KEY)) as ContactsDocument
    expect(contacts).toHaveLength(2)
    await closeHarness(host)
  })

  it('matches duplicates case-insensitively: CAROL@ ≡ carol@ (E12)', async () => {
    const host = await importHarness()
    const sourceFile = await writeCsv(host, 'email,name\nCAROL@X.com,Carol\n')
    await host.call('contacts_import_commit', { sourceFile })
    const second = commitPayloadOf(
      await host.call('contacts_import_commit', { sourceFile: await writeCsv(host, 'email,name\ncarol@x.com,,\n', 'tmp/again.csv') }),
    )
    expect(second.created).toBe(0)
    expect(second.merged).toBe(1)
    const contacts = (await host.store.get(MAIL_CONTACTS_KEY)) as ContactsDocument
    expect(contacts.map((contact) => contact.email)).toEqual(['carol@x.com'])
    await closeHarness(host)
  })

  it('restores the previous tags document when the contacts write fails (R16 atomicity)', async () => {
    const store = new ContactsWriteFailingStore()
    const host = await importHarness(store)
    // One pre-existing tag: the failed commit must leave the tags document untouched.
    await store.set(MAIL_TAGS_KEY, jsonDocument([{ id: 7, name: 'Existing' } as TagRecord]))
    const sourceFile = await writeCsv(host, 'email,tags\nnew@x.com,Marketing\n')
    const failed = await host.call('contacts_import_commit', { sourceFile })
    expect(failed['isError']).toBe(true)
    expect(errorPayload(failed).code).toBe('WRITE_FAILED')
    expect(errorPayload(failed).message).toContain('disk full')
    const tags = (await store.get(MAIL_TAGS_KEY)) as TagsDocument
    expect(tags.map((tag) => tag.name)).toEqual(['Existing'])
    await closeHarness(host)
  })
})
