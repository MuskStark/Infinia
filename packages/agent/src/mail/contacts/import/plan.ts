/**
 * Import planning (specs/mail R14–R16): validate the source rows, resolve
 * the tag names against the existing tags (case-insensitive reuse keeping
 * the stored casing, new tags in original casing) and plan every contact
 * against the existing contacts by lowercased email — `merge` fills blank
 * fields and unions tags, `skip` leaves duplicates untouched, `overwrite`
 * replaces fields and tag set. The plan carries the complete new tags and
 * contacts documents plus the counts, so the caller can write both in order
 * and roll the tags back if the contacts write fails (R16). `rowsTotal` and
 * `rowsValid` come from the source length and the row errors.
 */

import { normalizeEmailAddress, normalizeOptionalText } from '../addresses.js'
import { splitTagCell } from './tag-split.js'
import type { ImportExistingContact, ImportExistingTag } from './shapes.js'
import type { ImportRowError, ImportSource } from './types.js'

export type DuplicateMode = 'merge' | 'skip' | 'overwrite'

/** The planning options (the two tools' shared parameters, R16). */
export interface ImportOptions {
  duplicateMode: DuplicateMode
  tagDelimiter: string
}

/** The existing documents the plan reads and the clock value new contacts carry. */
export interface ImportPlanContext {
  contacts: readonly ImportExistingContact[]
  tags: readonly ImportExistingTag[]
  /** ISO-8601 UTC stamp for created contacts. */
  nowIso: string
}

/** One row of the planned tags document (existing rows verbatim, new ones appended). */
export interface ImportPlannedTag {
  id: number
  name: string
}

/** One row of the planned contacts document. */
export interface ImportPlannedContact {
  id: number
  email: string
  nickname: string | null
  notes: string | null
  tagIds: number[]
  createdAt: string
}

export interface ImportPlanCounts {
  created: number
  merged: number
  skipped: number
  /** Number of new tag records the plan adds. */
  tagsCreated: number
  /** Number of (contact, tag) pairs the plan adds over the existing document. */
  tagsAssigned: number
}

export interface ImportPlan {
  tags: ImportPlannedTag[]
  contacts: ImportPlannedContact[]
  counts: ImportPlanCounts
  /** Names of the tags this import creates, in first-seen order, original casing (R15). */
  createdTags: string[]
  /** Per-row problems (R14) — missing/invalid emails. */
  rowErrors: ImportRowError[]
}

const MISSING_EMAIL_MESSAGE = 'Missing email address'

/** Highest stored id of a document; new ids continue from `max + 1`. */
export function nextIdOf(records: readonly { id: number }[]): number {
  let highest = 0
  for (const record of records) if (record.id > highest) highest = record.id
  return highest + 1
}

/**
 * Plans the whole import against the current documents (R14–R15). Rows are
 * applied in file order, so a file containing the same email twice touches
 * its own earlier row the same way it would touch a stored contact.
 */
export function planImport(source: ImportSource, options: ImportOptions, context: ImportPlanContext): ImportPlan {
  const tags: ImportPlannedTag[] = context.tags.map((tag) => ({ id: tag.id, name: tag.name }))
  const tagIdsByName = new Map<string, number>()
  for (const tag of tags) tagIdsByName.set(tag.name.toLowerCase(), tag.id)
  let nextTagId = nextIdOf(context.tags)
  const createdTags: string[] = []

  const contacts: ImportPlannedContact[] = context.contacts.map((contact) => ({
    id: contact.id,
    email: contact.email,
    nickname: contact.nickname,
    notes: contact.notes,
    tagIds: [...contact.tagIds],
    createdAt: contact.createdAt,
  }))
  const contactByEmail = new Map<string, ImportPlannedContact>()
  for (const contact of contacts) contactByEmail.set(contact.email.toLowerCase(), contact)
  let nextContactId = nextIdOf(context.contacts)

  let created = 0
  let merged = 0
  let skipped = 0
  let tagsAssigned = 0
  const rowErrors: ImportRowError[] = []

  /** Resolves one row's tag names, creating case-insensitively-new tags in original casing (R15). */
  const resolveTagIds = (cell: string): number[] => {
    const ids: number[] = []
    for (const name of splitTagCell(cell, options.tagDelimiter)) {
      const key = name.toLowerCase()
      const known = tagIdsByName.get(key)
      if (known !== undefined) {
        if (!ids.includes(known)) ids.push(known)
        continue
      }
      const id = nextTagId
      nextTagId += 1
      tags.push({ id, name })
      tagIdsByName.set(key, id)
      createdTags.push(name)
      ids.push(id)
    }
    return ids
  }

  for (const row of source.rows) {
    const email = normalizeEmailAddress(row.email)
    if (email === null) {
      const trimmed = row.email.trim()
      rowErrors.push({
        row: row.row,
        message: trimmed === '' ? MISSING_EMAIL_MESSAGE : `Invalid email address: ${trimmed}`,
      })
      continue
    }
    const tagIds = resolveTagIds(row.tags)
    const existing = contactByEmail.get(email)
    if (existing === undefined) {
      const contact: ImportPlannedContact = {
        id: nextContactId,
        email,
        nickname: normalizeOptionalText(row.nickname),
        notes: normalizeOptionalText(row.notes),
        tagIds: [...tagIds],
        createdAt: context.nowIso,
      }
      nextContactId += 1
      contacts.push(contact)
      contactByEmail.set(email, contact)
      created += 1
      tagsAssigned += tagIds.length
      continue
    }
    if (options.duplicateMode === 'skip') {
      skipped += 1
      continue
    }
    if (options.duplicateMode === 'merge') {
      // Fill nickname/notes only from non-blank cells; union the tag sets (R15).
      if (existing.nickname === null) existing.nickname = normalizeOptionalText(row.nickname)
      if (existing.notes === null) existing.notes = normalizeOptionalText(row.notes)
      const added = tagIds.filter((id) => !existing.tagIds.includes(id))
      existing.tagIds.push(...added)
      merged += 1
      tagsAssigned += added.length
      continue
    }
    const previous = new Set(existing.tagIds)
    existing.nickname = normalizeOptionalText(row.nickname)
    existing.notes = normalizeOptionalText(row.notes)
    existing.tagIds = [...tagIds]
    merged += 1
    tagsAssigned += tagIds.filter((id) => !previous.has(id)).length
  }

  return {
    tags,
    contacts,
    counts: { created, merged, skipped, tagsCreated: createdTags.length, tagsAssigned },
    createdTags,
    rowErrors,
  }
}
