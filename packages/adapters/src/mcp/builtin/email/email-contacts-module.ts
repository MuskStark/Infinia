import { z } from 'zod'

import { nextIdOf, normalizeEmailAddress, normalizeOptionalText } from '@infinia/v2-agent'

import { EmailError } from './email-errors.js'
import type { EmailServiceContext } from './email-context.js'
import {
  EMPTY_CONTACTS,
  EMPTY_TAGS,
  type ContactsDocument,
  type TagsDocument,
} from './email-documents.js'
import { MAIL_CONTACTS_KEY, MAIL_TAGS_KEY } from './email-store.js'
import { parseArguments, type EmailToolModule, ID, ID_LIST } from './email-tools.js'
import { defineEmailTool, jsonDocument } from './email-tool-def.js'
import type { ContactRecord, TagRecord } from './email-types.js'
import { contactView } from './email-types.js'

/**
 * The contacts and tags card of the built-in `email` server (specs/mail
 * R6–R9, R30/R31): the model sees `contacts_query` only; every editing tool
 * (`contact_save`, `contact_delete`, `tag_save`, `tag_delete`,
 * `tags_assign`) and `tags_list` are app-only. Emails are stored trimmed and
 * lowercased with `@`; `tagIds` replace the whole tag set when given and
 * keep it when absent; tag names are case-insensitively unique and listed
 * `LOWER(name), id`; tag deletion cascades the assignments; `tags_assign`
 * only adds missing pairs and ignores empty lists.
 */

const contactsQuery = defineEmailTool({
  name: 'contacts_query',
  description:
    'Query contacts: substring match on the lowercased email and name, optionally ' +
    'restricted to contacts carrying any of the given tags.',
  readOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      query: { type: 'string' },
      tagIds: { type: 'array', items: { type: 'integer' } },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    },
  },
  arguments: z.strictObject({
    query: z.string().optional(),
    tagIds: ID_LIST.optional(),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
})

const contactSave = defineEmailTool({
  name: 'contact_save',
  description:
    'Create (no id) or update a contact. The email is required, lowercased and must contain @. ' +
    'tagIds, when given, replace the whole tag set (an empty array clears it).',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['email'],
    properties: {
      id: { type: 'integer', description: 'Absent = create a new contact' },
      email: { type: 'string' },
      nickname: { type: 'string' },
      notes: { type: 'string' },
      tagIds: { type: 'array', items: { type: 'integer' } },
    },
  },
  arguments: z.strictObject({
    id: ID.optional(),
    email: z.string(),
    nickname: z.string().optional(),
    notes: z.string().optional(),
    tagIds: ID_LIST.optional(),
  }),
})

const contactDelete = defineEmailTool({
  name: 'contact_delete',
  description: 'Delete one contact.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'integer' } },
  },
  arguments: z.strictObject({ id: ID }),
})

const tagsList = defineEmailTool({
  name: 'tags_list',
  description: 'List the contact tags sorted by lowercased name, then id.',
  appOnly: true,
  readOnly: true,
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  arguments: z.strictObject({}),
})

const tagSave = defineEmailTool({
  name: 'tag_save',
  description: 'Create (no id) or rename a tag. Names are unique case-insensitively.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['name'],
    properties: {
      id: { type: 'integer', description: 'Absent = create a new tag' },
      name: { type: 'string' },
    },
  },
  arguments: z.strictObject({
    id: ID.optional(),
    name: z.string(),
  }),
})

const tagDelete = defineEmailTool({
  name: 'tag_delete',
  description: 'Delete a tag and remove it from every contact.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'integer' } },
  },
  arguments: z.strictObject({ id: ID }),
})

const tagsAssign = defineEmailTool({
  name: 'tags_assign',
  description: 'Bulk-add tags to contacts: only missing (contact, tag) pairs are added.',
  appOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['contactIds', 'tagIds'],
    properties: {
      contactIds: { type: 'array', items: { type: 'integer' } },
      tagIds: { type: 'array', items: { type: 'integer' } },
    },
  },
  arguments: z.strictObject({
    contactIds: ID_LIST,
    tagIds: ID_LIST,
  }),
})

function invalidEmail(): EmailError {
  return new EmailError('INVALID_ARGUMENTS', "invalid arguments for 'contact_save': email must contain '@'", {
    path: 'email',
  })
}

function dedupeIds(ids: readonly number[]): number[] {
  return [...new Set(ids)]
}

async function queryContacts(
  ctx: EmailServiceContext,
  args: z.output<typeof contactsQuery.arguments>,
): Promise<{ contacts: ContactRecord[] }> {
  const contacts = await ctx.store.read<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS)
  const needle = (args.query ?? '').toLowerCase()
  const wantedTags = args.tagIds ?? []
  const matched = contacts
    .filter((contact) => {
      if (needle !== '' && !`${contact.email} ${contact.nickname ?? ''}`.toLowerCase().includes(needle)) return false
      if (wantedTags.length > 0 && !wantedTags.some((tagId) => contact.tagIds.includes(tagId))) return false
      return true
    })
    .sort((a, b) => a.id - b.id)
  const offset = args.offset ?? 0
  const limit = args.limit ?? 50
  return { contacts: matched.slice(offset, offset + limit).map(contactView) }
}

async function saveContact(
  ctx: EmailServiceContext,
  args: z.output<typeof contactSave.arguments>,
): Promise<ContactRecord> {
  const email = normalizeEmailAddress(args.email)
  if (email === null) throw invalidEmail()
  const nickname = args.nickname === undefined ? undefined : normalizeOptionalText(args.nickname)
  const notes = args.notes === undefined ? undefined : normalizeOptionalText(args.notes)
  const documents = await ctx.store.update<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS, (current) => {
    if (current.some((contact) => contact.email === email && contact.id !== args.id)) {
      throw new EmailError(
        'INVALID_ARGUMENTS',
        "invalid arguments for 'contact_save': a contact with this email already exists",
        { path: 'email' },
      )
    }
    if (args.id === undefined) {
      const record: ContactRecord = {
        id: nextIdOf(current),
        email,
        nickname: nickname ?? null,
        notes: notes ?? null,
        tagIds: args.tagIds === undefined ? [] : dedupeIds(args.tagIds),
        createdAt: new Date(ctx.clock.now()).toISOString(),
      }
      return jsonDocument([...current, record])
    }
    const existing = current.find((contact) => contact.id === args.id)
    if (existing === undefined) throw new EmailError('CONTACT_NOT_FOUND', `Contact not found: ${args.id}`)
    return jsonDocument(
      current.map((contact) =>
        contact.id === existing.id
        ? {
            ...contact,
            email,
            nickname: nickname === undefined ? contact.nickname : nickname,
            notes: notes === undefined ? contact.notes : notes,
            tagIds: args.tagIds === undefined ? contact.tagIds : dedupeIds(args.tagIds),
          }
          : contact,
      ),
    )
  })
  const saved = documents.find((contact) => contact.email === email)
  if (saved === undefined) throw new EmailError('CONTACT_NOT_FOUND', `Contact not found: ${email}`)
  return contactView(saved)
}

async function deleteContact(
  ctx: EmailServiceContext,
  args: z.output<typeof contactDelete.arguments>,
): Promise<{ deleted: boolean; id: number }> {
  await ctx.store.update<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS, (current) => {
    if (!current.some((contact) => contact.id === args.id)) {
      throw new EmailError('CONTACT_NOT_FOUND', `Contact not found: ${args.id}`)
    }
    return jsonDocument(current.filter((contact) => contact.id !== args.id))
  })
  return { deleted: true, id: args.id }
}

async function listTags(ctx: EmailServiceContext): Promise<{ tags: TagRecord[] }> {
  const tags = await ctx.store.read<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS)
  const sorted = [...tags].sort((a, b) => {
    const aKey = a.name.toLowerCase()
    const bKey = b.name.toLowerCase()
    return aKey === bKey ? a.id - b.id : aKey < bKey ? -1 : 1
  })
  return { tags: sorted }
}

async function saveTag(
  ctx: EmailServiceContext,
  args: z.output<typeof tagSave.arguments>,
): Promise<TagRecord> {
  const name = args.name.trim()
  if (name === '') {
    throw new EmailError('INVALID_ARGUMENTS', "invalid arguments for 'tag_save': 'name' is required", { path: 'name' })
  }
  const documents = await ctx.store.update<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS, (current) => {
    if (current.some((tag) => tag.name.toLowerCase() === name.toLowerCase() && tag.id !== args.id)) {
      throw new EmailError('TAG_EXISTS', `Tag name already exists: ${name}`)
    }
    if (args.id === undefined) return jsonDocument([...current, { id: nextIdOf(current), name }])
    if (!current.some((tag) => tag.id === args.id)) {
      throw new EmailError('TAG_NOT_FOUND', `Tag not found: ${args.id}`)
    }
    return jsonDocument(current.map((tag) => (tag.id === args.id ? { ...tag, name } : tag)))
  })
  const saved = documents.find((tag) => tag.name.toLowerCase() === name.toLowerCase())
  if (saved === undefined) throw new EmailError('TAG_NOT_FOUND', `Tag not found: ${name}`)
  return saved
}

async function deleteTag(
  ctx: EmailServiceContext,
  args: z.output<typeof tagDelete.arguments>,
): Promise<{ deleted: boolean; id: number }> {
  await ctx.store.update<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS, (current) => {
    if (!current.some((tag) => tag.id === args.id)) {
      throw new EmailError('TAG_NOT_FOUND', `Tag not found: ${args.id}`)
    }
    return jsonDocument(current.filter((tag) => tag.id !== args.id))
  })
  await ctx.store.update<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS, (current) =>
    jsonDocument(
      current.map((contact) =>
        contact.tagIds.includes(args.id)
          ? { ...contact, tagIds: contact.tagIds.filter((tagId) => tagId !== args.id) }
          : contact,
      ),
    ),
  )
  return { deleted: true, id: args.id }
}

async function assignTags(
  ctx: EmailServiceContext,
  args: z.output<typeof tagsAssign.arguments>,
): Promise<{ assigned: number }> {
  if (args.contactIds.length === 0 || args.tagIds.length === 0) return { assigned: 0 }
  let assigned = 0
  await ctx.store.update<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS, (current) =>
    jsonDocument(
      current.map((contact) => {
        if (!args.contactIds.includes(contact.id)) return contact
        const added = args.tagIds.filter((tagId) => !contact.tagIds.includes(tagId))
        if (added.length === 0) return contact
        assigned += added.length
        return { ...contact, tagIds: [...contact.tagIds, ...added] }
      }),
    ),
  )
  return { assigned }
}

/** The contacts and tags card module: the seven tools and their dispatcher. */
export function createEmailContactsModule(): EmailToolModule {
  const tools = [contactsQuery, contactSave, contactDelete, tagsList, tagSave, tagDelete, tagsAssign]
  return {
    tools,
    async handle(name, rawArguments, ctx) {
      switch (name) {
        case 'contacts_query':
          return await queryContacts(ctx, parseArguments(contactsQuery, rawArguments))
        case 'contact_save':
          return await saveContact(ctx, parseArguments(contactSave, rawArguments))
        case 'contact_delete':
          return await deleteContact(ctx, parseArguments(contactDelete, rawArguments))
        case 'tags_list':
          return await listTags(ctx)
        case 'tag_save':
          return await saveTag(ctx, parseArguments(tagSave, rawArguments))
        case 'tag_delete':
          return await deleteTag(ctx, parseArguments(tagDelete, rawArguments))
        case 'tags_assign':
          return await assignTags(ctx, parseArguments(tagsAssign, rawArguments))
        default:
          throw new EmailError('INTERNAL_ERROR', `tool ${name} is not part of the contacts card`)
      }
    },
  }
}
