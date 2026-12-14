import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../../types.js'
import { buildUnifiedDiff, splitLines } from '../internal/diff.js'
import { asRecord, byteLength, resolvePath, toToolResult, toolError, toolOutput } from '../internal/paths.js'
import { checkReadState, readStateKey } from '../../internal/read-state.js'
import { sha256Of } from '../../internal/sha256.js'
import { fullViewDraft } from '../internal/read-state-record.js'

/**
 * edit-file (card R1.9, specs/tools/builtin.md): replace an exact, unique
 * literal occurrence in a workspace file. Zero occurrences is EDIT_NOT_FOUND,
 * more than one without `replaceAll` is EDIT_AMBIGUOUS (R1.9 唯一匹配校验).
 * Output is the file-diff shape; all I/O goes through the injected `FsPort`.
 */

/** Byte budgets of the texts (builtin.md: ≤ 1_048_576 bytes each). */
const MAX_TEXT_BYTES = 1_048_576

export const editFileInputSchema = z.strictObject({
  /** Workspace-relative path of an existing file. */
  path: z.string(),
  /** Literal text to find — never a regex (builtin.md 字面匹配). */
  oldText: z
    .string()
    .min(1, { message: 'oldText must not be empty' })
    .refine((value) => byteLength(value) <= MAX_TEXT_BYTES, {
      message: `oldText exceeds the ${MAX_TEXT_BYTES} UTF-8 byte limit`,
    }),
  /** Replacement text; an empty string deletes (builtin.md 可为空串). */
  newText: z.string().refine((value) => byteLength(value) <= MAX_TEXT_BYTES, {
    message: `newText exceeds the ${MAX_TEXT_BYTES} UTF-8 byte limit`,
  }),
  /** Replace every occurrence instead of requiring uniqueness. */
  replaceAll: z.boolean().default(false),
})

export type EditFileInput = z.infer<typeof editFileInputSchema>

/** Common wrong-field-name spellings, renamed to `path` before validation (SPEC.md R19). */
const EDIT_FILE_ALIASES = { file: 'path', filepath: 'path', file_path: 'path' } as const

function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  let from = 0
  while (from <= haystack.length) {
    const at = haystack.indexOf(needle, from)
    if (at === -1) break
    count += 1
    from = at + needle.length
  }
  return count
}

function replaceLiteral(content: string, input: EditFileInput): string {
  if (input.replaceAll) return content.split(input.oldText).join(input.newText)
  const at = content.indexOf(input.oldText)
  return content.slice(0, at) + input.newText + content.slice(at + input.oldText.length)
}

async function executeEditFile(input: EditFileInput, ctx: ToolContext): Promise<ToolResult> {
  const resolved = await resolvePath(ctx, input.path)
  if ('ok' in resolved) return resolved

  let content: string
  try {
    const read = await ctx.ports.fs.readFile(resolved.root, resolved.path)
    // Binary files carry no text per the port contract, so no occurrence is
    // found and the tool reports EDIT_NOT_FOUND rather than corrupting them.
    content = read.binary ? '' : read.content
  } catch (error) {
    const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
    if (mapped !== undefined) return mapped
    throw error
  }

  // The stale-edit guard (builtin.md 〔2026-12-04 补〕, card C9): the model
  // must have read this file through the session's read-state map, the
  // recorded view must be complete (a windowed read is refused), and the
  // content must not have changed on disk since. Absent map (fakes, direct
  // tool tests) leaves the tool in its pre-C9 behavior.
  if (ctx.readState !== undefined) {
    const refusal = checkReadState({
      path: input.path,
      state: ctx.readState.get(readStateKey(resolved.root, resolved.path)),
      currentSha256: sha256Of(content),
      requireFullView: true,
    })
    if (refusal !== undefined) return toolError(refusal.code, refusal.message)
  }

  const occurrences = countOccurrences(content, input.oldText)
  if (occurrences === 0) {
    return toolError('EDIT_NOT_FOUND', `oldText was not found in ${input.path}`)
  }
  if (occurrences > 1 && !input.replaceAll) {
    return toolError(
      'EDIT_AMBIGUOUS',
      `oldText matches ${occurrences} locations in ${input.path}; pass replaceAll or widen the text`,
    )
  }

  const updated = replaceLiteral(content, input)
  try {
    await ctx.ports.fs.writeFile(resolved.root, resolved.path, updated)
  } catch (error) {
    const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
    if (mapped !== undefined) return mapped
    throw error
  }
  // The edit's own result becomes the new read state (builtin.md
  // 〔2026-12-04 补〕): consecutive edits in one turn need no re-read.
  ctx.readState?.record(
    readStateKey(resolved.root, resolved.path),
    await fullViewDraft(ctx, resolved.root, resolved.path, updated, false),
  )

  const diff = buildUnifiedDiff(`a/${input.path}`, input.path, splitLines(content), splitLines(updated))
  return toolOutput({
    path: input.path,
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    diff: diff.text,
  })
}

/**
 * The edit-file tool: capability write+workspace (builtin.md 清单, plan §3.4
 * 判定表 row `write workspace`).
 */
export function createEditFileTool(): Tool<EditFileInput> {
  return {
    name: 'edit-file',
    description: 'Replace an exact, unique text occurrence in a workspace file.',
    inputSchema: editFileInputSchema,
    aliases: EDIT_FILE_ALIASES,
    capability: { effect: 'write', scope: 'workspace' },
    execute: executeEditFile,
    target: (input) => input.path,
    targets: (input) => [input.path],
    summarize: (output) => {
      const record = asRecord(output)
      const path = typeof record.path === 'string' ? record.path : ''
      const added = typeof record.addedLines === 'number' ? record.addedLines : 0
      const removed = typeof record.removedLines === 'number' ? record.removedLines : 0
      return `edited ${path} (+${added} −${removed})`
    },
  }
}
