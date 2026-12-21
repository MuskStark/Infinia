import { z } from 'zod'

import {
  ImportFileError,
  planImport,
  readImportSource,
  type DuplicateMode,
  type ImportOptions,
  type ImportRowError,
  type ImportSource,
} from '@infinia/v2-agent'

import { EmailError } from './email-errors.js'
import { rootFor, type EmailServiceContext } from './email-context.js'
import {
  EMPTY_CONTACTS,
  EMPTY_TAGS,
  type ContactsDocument,
  type TagsDocument,
} from './email-documents.js'
import { MAIL_CONTACTS_KEY, MAIL_TAGS_KEY } from './email-store.js'
import { mapPortError, parseArguments, type EmailToolModule } from './email-tools.js'
import { defineEmailTool, jsonDocument, messageOf } from './email-tool-def.js'
import type { ContactRecord, TagRecord } from './email-types.js'

/**
 * The contact-import card of the built-in `email` server (specs/mail R10,
 * R16, R30/R31): two stateless app-only tools over the pure engine —
 * `contacts_import_preview` parses and plans without writing anything, and
 * `contacts_import_commit` re-parses the same file and applies the plan
 * atomically: the tags document is written first, then the contacts one, and
 * a failing contacts write restores the previous tags document (R16). The
 * commit's counts are the authoritative ones.
 */

const DUPLICATE_MODES = ['merge', 'skip', 'overwrite'] as const

const importArguments = z.strictObject({
  sourceFile: z.string(),
  duplicateMode: z.enum(DUPLICATE_MODES).optional(),
  tagDelimiter: z.string().optional(),
})

type ImportArgs = z.output<typeof importArguments>

const contactsImportPreview = defineEmailTool({
  name: 'contacts_import_preview',
  description:
    'Parse a contacts CSV or .xlsx file and plan the import against the stored contacts. Writes nothing.',
  appOnly: true,
  readOnly: true,
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['sourceFile'],
    properties: {
      sourceFile: { type: 'string', description: 'Absolute or workspace-relative path of the .csv/.txt/.xlsx file' },
      duplicateMode: { enum: ['merge', 'skip', 'overwrite'], description: 'Default merge' },
      tagDelimiter: { type: 'string', description: "'auto' (default) or a single character" },
    },
  },
  arguments: importArguments,
})

const contactsImportCommit = defineEmailTool({
  name: 'contacts_import_commit',
  description:
    'Re-parse the contacts file and apply the import atomically: new tags first, then the contacts. ' +
    'The commit counts are authoritative.',
  appOnly: true,
  inputSchema: contactsImportPreview.inputSchema,
  arguments: importArguments,
})

/** Maps the engine's file-level aborts onto the email error surface. */
function importFileFailure(error: unknown): EmailError {
  if (error instanceof ImportFileError) {
    return error.code === 'EMAIL_COLUMN_MISSING'
      ? new EmailError('EMAIL_COLUMN_MISSING', error.message)
      : new EmailError('INTERNAL_ERROR', error.message)
  }
  return new EmailError('INTERNAL_ERROR', messageOf(error))
}

/** Reads the source file through `rootFor` and parses it with the pure engine. */
async function parseSource(
  ctx: EmailServiceContext,
  sessionId: string | null,
  sourceFile: string,
): Promise<ImportSource> {
  const rooted = await rootFor(ctx, sessionId, sourceFile)
  let bytes: Uint8Array
  try {
    bytes = (await ctx.fs.readBytes(rooted.root, rooted.path)).bytes
  } catch (error) {
    throw mapPortError(error) ?? new EmailError('INTERNAL_ERROR', messageOf(error))
  }
  const fileName = rooted.path.split('/').pop() ?? rooted.path
  try {
    return readImportSource(fileName, bytes)
  } catch (error) {
    throw importFileFailure(error)
  }
}

function optionsOf(args: ImportArgs): ImportOptions {
  return {
    duplicateMode: (args.duplicateMode ?? 'merge') as DuplicateMode,
    tagDelimiter: args.tagDelimiter ?? 'auto',
  }
}

async function readDocuments(ctx: EmailServiceContext): Promise<{ tags: TagRecord[]; contacts: ContactRecord[] }> {
  const [tags, contacts] = await Promise.all([
    ctx.store.read<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS),
    ctx.store.read<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS),
  ])
  return { tags, contacts }
}

function combinedErrors(source: ImportSource, rowErrors: readonly ImportRowError[]): ImportRowError[] {
  return [...source.fileErrors, ...rowErrors]
}

async function previewImport(
  ctx: EmailServiceContext,
  args: ImportArgs,
  sessionId: string | null,
): Promise<{
  rowsTotal: number
  rowsValid: number
  created: number
  merged: number
  skipped: number
  createdTags: string[]
  errors: ImportRowError[]
}> {
  const source = await parseSource(ctx, sessionId, args.sourceFile)
  const stored = await readDocuments(ctx)
  const plan = planImport(source, optionsOf(args), {
    contacts: stored.contacts,
    tags: stored.tags,
    nowIso: new Date(ctx.clock.now()).toISOString(),
  })
  return {
    rowsTotal: source.rows.length,
    rowsValid: source.rows.length - plan.rowErrors.length,
    created: plan.counts.created,
    merged: plan.counts.merged,
    skipped: plan.counts.skipped,
    createdTags: plan.createdTags,
    errors: combinedErrors(source, plan.rowErrors),
  }
}

async function commitImport(
  ctx: EmailServiceContext,
  args: ImportArgs,
  sessionId: string | null,
): Promise<{
  created: number
  merged: number
  skipped: number
  tagsCreated: number
  tagsAssigned: number
  errors: ImportRowError[]
}> {
  const source = await parseSource(ctx, sessionId, args.sourceFile)
  const stored = await readDocuments(ctx)
  const plan = planImport(source, optionsOf(args), {
    contacts: stored.contacts,
    tags: stored.tags,
    nowIso: new Date(ctx.clock.now()).toISOString(),
  })
  // R16 atomicity: compute both documents from the current ones, write the
  // tags first, then the contacts; a failing contacts write restores the
  // previous tags document so no half-applied tags remain.
  await ctx.store.update<TagsDocument>(MAIL_TAGS_KEY, EMPTY_TAGS, () => jsonDocument(plan.tags))
  try {
    await ctx.store.update<ContactsDocument>(MAIL_CONTACTS_KEY, EMPTY_CONTACTS, () => jsonDocument(plan.contacts))
  } catch (error) {
    await ctx.store.write(MAIL_TAGS_KEY, jsonDocument(stored.tags))
    throw error instanceof EmailError
      ? error
      : new EmailError('WRITE_FAILED', `could not store the imported contacts: ${messageOf(error)}`)
  }
  return {
    created: plan.counts.created,
    merged: plan.counts.merged,
    skipped: plan.counts.skipped,
    tagsCreated: plan.counts.tagsCreated,
    tagsAssigned: plan.counts.tagsAssigned,
    errors: combinedErrors(source, plan.rowErrors),
  }
}

/** The import card module: the two app-only tools and their dispatcher. */
export function createEmailImportModule(): EmailToolModule {
  const tools = [contactsImportPreview, contactsImportCommit]
  return {
    tools,
    async handle(name, rawArguments, ctx, sessionId) {
      if (name !== 'contacts_import_preview' && name !== 'contacts_import_commit') {
        throw new EmailError('INTERNAL_ERROR', `tool ${name} is not part of the import card`)
      }
      const definition = name === 'contacts_import_commit' ? contactsImportCommit : contactsImportPreview
      const args: ImportArgs = parseArguments(definition, rawArguments)
      return name === 'contacts_import_commit'
        ? await commitImport(ctx, args, sessionId)
        : await previewImport(ctx, args, sessionId)
    },
  }
}
