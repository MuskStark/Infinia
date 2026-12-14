import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../../types.js'
import { buildUnifiedDiff, splitLines } from '../internal/diff.js'
import { asRecord, byteLength, resolvePath, toToolResult, toolError, toolOutput } from '../internal/paths.js'
import { checkReadState, readStateKey } from '../../internal/read-state.js'
import { sha256Of } from '../../internal/sha256.js'
import { fullViewDraft } from '../internal/read-state-record.js'

/**
 * write-file (card R1.9, specs/tools/builtin.md): create or overwrite a text
 * file, creating missing parent directories. Output is the file-diff shape —
 * `{path, addedLines, removedLines, diff}` — computed by the shared pure
 * unified-diff builder; all I/O goes through the injected `FsPort`.
 */

/** Byte budget of one write (builtin.md: UTF-8 ≤ 1_048_576 bytes → INVALID_INPUT). */
const MAX_CONTENT_BYTES = 1_048_576

export const writeFileInputSchema = z.strictObject({
  /** Workspace-relative path; normalized and checked against the authorized roots. */
  path: z.string(),
  /** Full new text; byte-bounded (builtin.md schema max). */
  content: z.string().refine((value) => byteLength(value) <= MAX_CONTENT_BYTES, {
    message: `content exceeds the ${MAX_CONTENT_BYTES} UTF-8 byte limit`,
  }),
})

export type WriteFileInput = z.infer<typeof writeFileInputSchema>

/** Common wrong-field-name spellings, renamed to `path` before validation (SPEC.md R19). */
const WRITE_FILE_ALIASES = { file: 'path', filepath: 'path', file_path: 'path' } as const

async function executeWriteFile(input: WriteFileInput, ctx: ToolContext): Promise<ToolResult> {
  const resolved = await resolvePath(ctx, input.path)
  if ('ok' in resolved) return resolved

  let existing: 'absent' | 'file' | 'other' = 'absent'
  let previous = ''
  try {
    const stat = await ctx.ports.fs.stat(resolved.root, resolved.path)
    if (stat !== null && stat.kind !== 'file') existing = 'other'
    else if (stat !== null) {
      existing = 'file'
      const read = await ctx.ports.fs.readFile(resolved.root, resolved.path)
      previous = read.binary ? '' : read.content
    }
  } catch (error) {
    const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
    if (mapped !== undefined) return mapped
    throw error
  }
  if (existing === 'other') return toolError('PATH_NOT_A_FILE', `not a file: ${input.path}`)

  // The stale-edit guard (builtin.md 〔2026-12-04 补〕, card C9): overwriting
  // an existing file requires a read whose hash still matches the disk; a
  // file that does not exist yet needs no read. A windowed (partial) view is
  // accepted here — only edit-file requires the full view — because the
  // recorded hash always covers the full content.
  if (existing === 'file' && ctx.readState !== undefined) {
    const refusal = checkReadState({
      path: input.path,
      state: ctx.readState.get(readStateKey(resolved.root, resolved.path)),
      currentSha256: sha256Of(previous),
      requireFullView: false,
    })
    if (refusal !== undefined) return toolError(refusal.code, refusal.message)
  }

  try {
    await ctx.ports.fs.writeFile(resolved.root, resolved.path, input.content)
  } catch (error) {
    const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
    if (mapped !== undefined) return mapped
    throw error
  }
  // The write's own content becomes the new read state (builtin.md
  // 〔2026-12-04 补〕), so an overwrite followed by an edit needs no re-read.
  ctx.readState?.record(
    readStateKey(resolved.root, resolved.path),
    await fullViewDraft(ctx, resolved.root, resolved.path, input.content, false),
  )

  const oldLabel = existing === 'file' ? `a/${input.path}` : '/dev/null'
  const diff = buildUnifiedDiff(oldLabel, input.path, splitLines(previous), splitLines(input.content))
  return toolOutput({
    path: input.path,
    addedLines: diff.addedLines,
    removedLines: diff.removedLines,
    diff: diff.text,
  })
}

/**
 * The write-file tool: capability write+workspace (builtin.md 清单, plan §3.4
 * 判定表 row `write workspace` → deny under read-only, allow under
 * workspace-write).
 */
export function createWriteFileTool(): Tool<WriteFileInput> {
  return {
    name: 'write-file',
    description: 'Create or overwrite a text file in the workspace; missing parent directories are created.',
    inputSchema: writeFileInputSchema,
    aliases: WRITE_FILE_ALIASES,
    capability: { effect: 'write', scope: 'workspace' },
    execute: executeWriteFile,
    target: (input) => input.path,
    targets: (input) => [input.path],
    summarize: (output) => {
      const record = asRecord(output)
      const path = typeof record.path === 'string' ? record.path : ''
      const added = typeof record.addedLines === 'number' ? record.addedLines : 0
      return `wrote ${path} (+${added} lines)`
    },
  }
}
