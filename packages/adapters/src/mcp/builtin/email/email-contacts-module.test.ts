import { describe, expect, it } from 'vitest'

import { createEmailContactsModule } from './email-contacts-module.js'
import type { ContactRecord } from './email-types.js'
import { closeHarness, errorPayload, harness, type EmailTestHarness } from './email-modules-test-support.js'

/**
 * The contacts and tags card over the hosted server (specs/mail R6–R9):
 * email normalization and the tag-set replace/keep rule, tag uniqueness and
 * ordering with the assignment cascade, the assign-only-missing bulk rule,
 * and the query matching/paging.
 */

async function contactsHarness(): Promise<EmailTestHarness> {
  return await harness([createEmailContactsModule()])
}

interface TagView {
  id: number
  name: string
}

async function tagsOf(host: EmailTestHarness): Promise<TagView[]> {
  const result = await host.call('tags_list')
  return ((result['structuredContent'] as { tags: TagView[] }).tags)
}

describe('contact_save (R6)', () => {
  it('creates a contact with a lowercased email and trimmed optional text', async () => {
    const host = await contactsHarness()
    const saved = await host.call('contact_save', {
      email: '  Alice@Example.COM ',
      nickname: '  Alice Chen ',
      notes: '  Big client ',
    })
    expect(saved['structuredContent']).toMatchObject({
      id: 1,
      email: 'alice@example.com',
      nickname: 'Alice Chen',
      notes: 'Big client',
      tagIds: [],
    })
    expect(typeof (saved['structuredContent'] as ContactRecord).createdAt).toBe('string')
    await closeHarness(host)
  })

  it('answers INVALID_ARGUMENTS for an email without @', async () => {
    const host = await contactsHarness()
    const failed = await host.call('contact_save', { email: 'not-an-email' })
    expect(errorPayload(failed).code).toBe('INVALID_ARGUMENTS')
    await closeHarness(host)
  })

  it('keeps the tag set when tagIds is absent, replaces it when given (empty clears)', async () => {
    const host = await contactsHarness()
    const tag = (await host.call('tag_save', { name: 'VIP' }))['structuredContent'] as TagView
    const created = (await host.call('contact_save', { email: 'a@x.com', tagIds: [tag.id] }))['structuredContent'] as ContactRecord
    expect(created.tagIds).toEqual([tag.id])
    const kept = (await host.call('contact_save', { id: created.id, email: 'a@x.com', nickname: 'A' }))['structuredContent'] as ContactRecord
    expect(kept.tagIds).toEqual([tag.id])
    expect(kept.nickname).toBe('A')
    const cleared = (await host.call('contact_save', { id: created.id, email: 'a@x.com', tagIds: [] }))['structuredContent'] as ContactRecord
    expect(cleared.tagIds).toEqual([])
    await closeHarness(host)
  })

  it('refuses an unknown id and a duplicate email', async () => {
    const host = await contactsHarness()
    await host.call('contact_save', { email: 'a@x.com' })
    const missing = await host.call('contact_save', { id: 9, email: 'b@x.com' })
    expect(errorPayload(missing).code).toBe('CONTACT_NOT_FOUND')
    const duplicate = await host.call('contact_save', { email: 'A@X.com' })
    expect(errorPayload(duplicate).code).toBe('INVALID_ARGUMENTS')
    await closeHarness(host)
  })
})

describe('tags (R7)', () => {
  it('creates tags, lists them LOWER(name), id, and renames by id', async () => {
    const host = await contactsHarness()
    const first = (await host.call('tag_save', { name: 'vip' }))['structuredContent'] as TagView
    const second = (await host.call('tag_save', { name: 'Marketing' }))['structuredContent'] as TagView
    const listed = await tagsOf(host)
    expect(listed).toEqual([
      { id: second.id, name: 'Marketing' },
      { id: first.id, name: 'vip' },
    ])
    const renamed = await host.call('tag_save', { id: second.id, name: 'marketing' })
    expect(renamed['structuredContent']).toEqual({ id: second.id, name: 'marketing' })
    await closeHarness(host)
  })

  it('answers TAG_EXISTS for a case-insensitive duplicate and INVALID_ARGUMENTS for a blank name', async () => {
    const host = await contactsHarness()
    await host.call('tag_save', { name: 'VIP' })
    const duplicate = await host.call('tag_save', { name: 'vip' })
    expect(errorPayload(duplicate)).toMatchObject({ code: 'TAG_EXISTS', message: 'Tag name already exists: vip' })
    const blank = await host.call('tag_save', { name: '   ' })
    expect(errorPayload(blank).code).toBe('INVALID_ARGUMENTS')
    await closeHarness(host)
  })

  it('deleting a tag cascades the assignments', async () => {
    const host = await contactsHarness()
    const tag = (await host.call('tag_save', { name: 'VIP' }))['structuredContent'] as TagView
    await host.call('contact_save', { email: 'a@x.com', tagIds: [tag.id] })
    const deleted = await host.call('tag_delete', { id: tag.id })
    expect(deleted['structuredContent']).toEqual({ deleted: true, id: tag.id })
    const contacts = (await host.call('contacts_query'))['structuredContent'] as { contacts: ContactRecord[] }
    expect(contacts.contacts[0]?.tagIds).toEqual([])
    const unknown = await host.call('tag_delete', { id: tag.id })
    expect(errorPayload(unknown).code).toBe('TAG_NOT_FOUND')
    await closeHarness(host)
  })
})

describe('tags_assign (R8)', () => {
  it('adds only the missing pairs and answers 0 for a repeat or an empty list', async () => {
    const host = await contactsHarness()
    const tagA = (await host.call('tag_save', { name: 'A' }))['structuredContent'] as TagView
    const tagB = (await host.call('tag_save', { name: 'B' }))['structuredContent'] as TagView
    const alice = (await host.call('contact_save', { email: 'a@x.com' }))['structuredContent'] as ContactRecord
    const bob = (await host.call('contact_save', { email: 'b@x.com' }))['structuredContent'] as ContactRecord
    const first = await host.call('tags_assign', { contactIds: [alice.id, bob.id], tagIds: [tagA.id, tagB.id] })
    expect(first['structuredContent']).toEqual({ assigned: 4 })
    const repeat = await host.call('tags_assign', { contactIds: [alice.id], tagIds: [tagA.id] })
    expect(repeat['structuredContent']).toEqual({ assigned: 0 })
    const empty = await host.call('tags_assign', { contactIds: [], tagIds: [tagA.id] })
    expect(empty['structuredContent']).toEqual({ assigned: 0 })
    const contacts = (await host.call('contacts_query'))['structuredContent'] as { contacts: ContactRecord[] }
    expect(contacts.contacts.map((contact) => contact.tagIds)).toEqual([
      [tagA.id, tagB.id],
      [tagA.id, tagB.id],
    ])
    await closeHarness(host)
  })
})

describe('contacts_query (R9)', () => {
  it('matches a substring over the lowercased email and name, and filters by any tag', async () => {
    const host = await contactsHarness()
    const vip = (await host.call('tag_save', { name: 'VIP' }))['structuredContent'] as TagView
    const sales = (await host.call('tag_save', { name: 'Sales' }))['structuredContent'] as TagView
    await host.call('contact_save', { email: 'carol@x.com', nickname: 'Carol', tagIds: [vip.id] })
    await host.call('contact_save', { email: 'dave@x.com', nickname: 'Dave', tagIds: [sales.id] })
    const byQuery = (await host.call('contacts_query', { query: 'CARO' }))['structuredContent'] as { contacts: ContactRecord[] }
    expect(byQuery.contacts.map((contact) => contact.email)).toEqual(['carol@x.com'])
    const byTag = (await host.call('contacts_query', { tagIds: [sales.id] }))['structuredContent'] as { contacts: ContactRecord[] }
    expect(byTag.contacts.map((contact) => contact.email)).toEqual(['dave@x.com'])
    const none = (await host.call('contacts_query', { query: 'zzz' }))['structuredContent'] as { contacts: ContactRecord[] }
    expect(none.contacts).toEqual([])
    await closeHarness(host)
  })

  it('pages with offset and limit (limit defaults to 50)', async () => {
    const host = await contactsHarness()
    for (const local of ['a', 'b', 'c']) {
      await host.call('contact_save', { email: `${local}@x.com` })
    }
    const page = (await host.call('contacts_query', { offset: 1, limit: 1 }))['structuredContent'] as { contacts: ContactRecord[] }
    expect(page.contacts.map((contact) => contact.email)).toEqual(['b@x.com'])
    await closeHarness(host)
  })

  it('rejects an out-of-range limit with the strict envelope', async () => {
    const host = await contactsHarness()
    const failed = await host.call('contacts_query', { limit: 101 })
    expect(errorPayload(failed).code).toBe('INVALID_ARGUMENTS')
    await closeHarness(host)
  })
})
