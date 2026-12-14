/// <reference types="node" />

import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../../types.js'
import { splitLines } from '../internal/diff.js'
import { asRecord, clampInt, resolvePath, toToolResult, toolError, toolOutput } from '../internal/paths.js'
import { readStateKey } from '../../internal/read-state.js'
import { fullViewDraft } from '../internal/read-state-record.js'

/**
 * read-file (card R1.9, specs/tools/builtin.md): read a text file wholly or
 * by line range; image files come back as a base64 reference. All I/O goes
 * through the injected `FsPort` after path normalization (S-02 R8).
 */

/** Line window per read (builtin.md: 1–2000, out-of-range takes the boundary). */
const MAX_LINE_COUNT = 2000
/** Image reads above this byte size fail with CONTENT_TOO_LARGE (builtin.md 5 MiB). */
const MAX_IMAGE_BYTES = 5_242_880

/** Extension → media type for the image branch (builtin.md example: image/png). */
export const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
}

export const readFileInputSchema = z.strictObject({
  /** Workspace-relative path; normalized and checked against the authorized roots. */
  path: z.string(),
  /** First line returned, 1-based; below 1 is INVALID_INPUT (builtin.md example). */
  offsetLine: z.number().int().min(1).default(1),
  /** Window size; clamped into 1–2000 (builtin.md 超界取边界值). */
  lineCount: z.number().int().default(2000),
})

export type ReadFileInput = z.infer<typeof readFileInputSchema>

/** Common wrong-field-name spellings, renamed to `path` before validation (SPEC.md R19). */
const READ_FILE_ALIASES = { file: 'path', filepath: 'path', file_path: 'path' } as const

function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.')
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (dot <= slash) return ''
  return path.slice(dot + 1).toLowerCase()
}

/** 5 MiB in KiB terms for the summary line (builtin.md summary format). */
function kibOf(bytes: number): number {
  return Math.max(1, Math.round(bytes / 1024))
}

async function executeReadFile(input: ReadFileInput, ctx: ToolContext): Promise<ToolResult> {
  const resolved = await resolvePath(ctx, input.path)
  if ('ok' in resolved) return resolved

  let read
  try {
    read = await ctx.ports.fs.readFile(resolved.root, resolved.path)
  } catch (error) {
    const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
    if (mapped !== undefined) return mapped
    throw error
  }

  if (read.binary) {
    // Image reads record no read-state (builtin.md 〔2026-12-04 补〕): their
    // bytes are not editable text, so there is nothing for the guard to keep.
    const mediaType = IMAGE_MEDIA_TYPES[extensionOf(input.path)]
    if (mediaType === undefined) {
      return toolError('UNSUPPORTED_BINARY', `file is binary and not a supported image: ${input.path}`)
    }
    // Real bytes through `readBytes` (plan §9.4 todo 1): the base64 payload
    // carries the actual image, not a placeholder encoding of empty text.
    let bytes
    try {
      bytes = await ctx.ports.fs.readBytes(resolved.root, resolved.path, { maxBytes: MAX_IMAGE_BYTES })
    } catch (error) {
      const mapped = toToolResult(error, input.path, { code: 'FILE_NOT_FOUND', noun: 'file' })
      if (mapped !== undefined) return mapped
      throw error
    }
    if (bytes.truncated) {
      return toolError('CONTENT_TOO_LARGE', `image exceeds the 5 MiB read limit: ${input.path}`)
    }
    return toolOutput({
      kind: 'image',
      path: input.path,
      mediaType,
      contentBase64: Buffer.from(bytes.bytes).toString('base64'),
    })
  }

  const lines = splitLines(read.content)
  const totalLines = lines.length
  const lineCount = clampInt(input.lineCount, 1, MAX_LINE_COUNT)
  const start = input.offsetLine - 1
  const windowLines = start >= totalLines ? [] : lines.slice(start, start + lineCount)
  // Record the read for the session's stale-edit guard (builtin.md
  // 〔2026-12-04 补〕, card C9): the hash covers the FULL current content even
  // when only a window was shown, so any later external change is detected.
  // A read that did not cover the whole file is a partial view — edit-file
  // refuses it, write-file accepts it while the hash still matches.
  if (ctx.readState !== undefined) {
    const covered = input.offsetLine <= 1 && start + lineCount >= totalLines
    ctx.readState.record(
      readStateKey(resolved.root, resolved.path),
      await fullViewDraft(ctx, resolved.root, resolved.path, read.content, !covered),
    )
  }
  return toolOutput({
    kind: 'text',
    path: input.path,
    content: windowLines.join('\n'),
    offsetLine: input.offsetLine,
    totalLines,
    truncated: start + lineCount < totalLines,
  })
}

/**
 * The read-file tool: capability read+workspace (builtin.md 清单, plan §3.4
 * 判定表 row `read workspace` → allow in every sandbox).
 */
export function createReadFileTool(): Tool<ReadFileInput> {
  return {
    name: 'read-file',
    description: 'Read a text file from the workspace, wholly or by line range; images return base64.',
    inputSchema: readFileInputSchema,
    aliases: READ_FILE_ALIASES,
    capability: { effect: 'read', scope: 'workspace' },
    concurrentSafe: () => true,
    execute: executeReadFile,
    target: (input) => input.path,
    summarize: (output) => {
      const record = asRecord(output)
      const path = typeof record.path === 'string' ? record.path : ''
      if (record.kind === 'image') {
        const mediaType = typeof record.mediaType === 'string' ? record.mediaType : 'unknown'
        const base64 = typeof record.contentBase64 === 'string' ? record.contentBase64 : ''
        return `read ${path} (${mediaType}, ${kibOf(Math.floor((base64.length * 3) / 4))} KiB)`
      }
      const content = typeof record.content === 'string' ? record.content : ''
      return `read ${path} (${splitLines(content).length} lines)`
    },
  }
}
