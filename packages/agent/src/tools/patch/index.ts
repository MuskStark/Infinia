import { z } from 'zod'

import type { Tool, ToolContext, ToolResult } from '../types.js'
import { buildUnifiedDiff, splitLines } from '../files/internal/diff.js'
import { asRecord, byteLength, resolvePath, toToolResult, toolError, toolOutput } from '../files/internal/paths.js'
import { fullViewDraft } from '../files/internal/read-state-record.js'
import { checkReadState, readStateKey } from '../internal/read-state.js'
import { sha256Of } from '../internal/sha256.js'

/**
 * apply-patch (card R2.12, specs/tools/builtin.md §apply-patch). The patch
 * grammar is defined fresh in the spec (〔2026-12-03 补〕) in the common
 * unified-diff idiom: `*** Begin Patch` / `*** Add File:` / `*** Update
 * File:` / `*** Delete File:` sections with `@@` hunk markers and ` `/`-`/`+`
 * body lines. `parsePatch` and `applyPatchHunks` are pure; the tool reaches
 * the workspace only through the injected `FsPort` and applies the whole
 * patch atomically: every file is validated (paths, existence, unique hunk
 * matches) before the first byte is written.
 */

export const PATCH_BEGIN_MARKER = '*** Begin Patch'
export const PATCH_END_MARKER = '*** End Patch'

const SECTION_HEADER = /^\*\*\* (Add|Update|Delete) File: (.*)$/

/** Tool error codes (builtin.md 错误码表; INVALID_INPUT comes from the runner). */
export const APPLY_PATCH_ERROR_CODES = {
  invalid: 'PATCH_INVALID',
  empty: 'PATCH_EMPTY',
  conflict: 'PATCH_CONFLICT',
  notFound: 'FILE_NOT_FOUND',
  alreadyExists: 'FILE_ALREADY_EXISTS',
} as const

/** Parse/apply failure codes carried by {@link PatchError}. */
export type PatchErrorCode = 'PATCH_INVALID' | 'PATCH_EMPTY' | 'PATCH_CONFLICT'

/** Thrown by `parsePatch` and `applyPatchHunks`; `line` is 1-based or null. */
export class PatchError extends Error {
  readonly code: PatchErrorCode
  readonly line: number | null

  constructor(code: PatchErrorCode, message: string, line: number | null) {
    super(message)
    this.name = 'PatchError'
    this.code = code
    this.line = line
  }
}

/** One `@@` replacement: the matched block and what replaces it. */
export interface PatchHunk {
  /** Context + removed lines, in patch order (the unique match block). */
  oldLines: string[]
  /** Context + added lines, in patch order (the replacement). */
  newLines: string[]
}

/** One file section of a parsed patch. */
export interface PatchFileOp {
  path: string
  op: 'add' | 'update' | 'delete'
  /** `add` → one `oldLines: []` hunk; `delete` → `[]`. */
  hunks: PatchHunk[]
}

/** The pure parse result (builtin.md 应用语义). */
export interface ParsedPatch {
  files: PatchFileOp[]
}

function invalid(message: string, line: number): PatchError {
  return new PatchError('PATCH_INVALID', `${message} (line ${line})`, line)
}

/** A section being assembled, before it is closed into a {@link PatchFileOp}. */
interface DraftSection {
  path: string
  op: 'add' | 'update' | 'delete'
  addLines: string[]
  hunks: DraftHunk[]
}

interface DraftHunk {
  oldLines: string[]
  newLines: string[]
  changes: number
  /** 1-based line of the `@@` header, for the no-change error. */
  startLine: number
}

/** Spec grammar: workspace-relative forward-slash paths, no dot segments. */
function validatePatchPath(raw: string, line: number): string {
  const path = raw.trim()
  if (path === '') throw invalid('file section header needs a path', line)
  if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) {
    throw invalid(`path must be workspace-relative with forward slashes: ${path}`, line)
  }
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw invalid(`path must not contain empty, '.' or '..' segments: ${path}`, line)
    }
  }
  return path
}

/**
 * Drop trailing empty context lines from a closing hunk: they are formatting
 * residue (editors strip trailing whitespace) and carry no match information.
 * Shortening a match block can only turn a unique match into several (a loud
 * PATCH_CONFLICT), never move it.
 */
function closeHunk(draft: DraftHunk): PatchHunk {
  while (draft.oldLines[draft.oldLines.length - 1] === '' && draft.newLines[draft.newLines.length - 1] === '') {
    draft.oldLines.pop()
    draft.newLines.pop()
  }
  if (draft.changes === 0) {
    throw invalid('a hunk must contain at least one "-" or "+" line', draft.startLine)
  }
  return { oldLines: draft.oldLines, newLines: draft.newLines }
}

/** Fold a finished section draft into its parsed form (hunks closed here). */
function closeSection(draft: DraftSection): PatchFileOp {
  if (draft.op === 'add') {
    return { path: draft.path, op: 'add', hunks: [{ oldLines: [], newLines: draft.addLines }] }
  }
  if (draft.op === 'delete') return { path: draft.path, op: 'delete', hunks: [] }
  return { path: draft.path, op: 'update', hunks: draft.hunks.map(closeHunk) }
}

/**
 * Parse patch text per builtin.md §apply-patch 补丁语法. Throws
 * `PatchError`(`PATCH_INVALID`, with the 1-based line) on any grammar
 * violation and `PatchError`(`PATCH_EMPTY`) for a patch without sections.
 */
export function parsePatch(text: string): ParsedPatch {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()

  if (lines[0] !== PATCH_BEGIN_MARKER) {
    throw invalid('patch must start with the exact line "*** Begin Patch"', 1)
  }

  const files: PatchFileOp[] = []
  const seen = new Set<string>()
  let section: DraftSection | null = null
  let ended = false

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (line === PATCH_END_MARKER) {
      if (section !== null) {
        files.push(closeSection(section))
        section = null
      }
      for (let j = i + 1; j < lines.length; j += 1) {
        if ((lines[j] ?? '').trim() !== '') {
          throw invalid('only blank lines may follow "*** End Patch"', j + 1)
        }
      }
      ended = true
      break
    }

    const header = SECTION_HEADER.exec(line)
    if (header !== null) {
      const op = (header[1] ?? '').toLowerCase() as DraftSection['op']
      const path = validatePatchPath(header[2] ?? '', i + 1)
      if (seen.has(path)) throw invalid(`path appears twice in the patch: ${path}`, i + 1)
      seen.add(path)
      if (section !== null) files.push(closeSection(section))
      section = { path, op, addLines: [], hunks: [] }
      continue
    }
    if (line.startsWith('*** ')) throw invalid(`unknown section header: ${line}`, i + 1)

    if (section === null) {
      // Blank padding between Begin and the first section carries nothing.
      if (line.trim() === '') continue
      throw invalid('patch body line outside a file section', i + 1)
    }

    if (section.op === 'add') {
      if (!line.startsWith('+')) throw invalid('every Add File body line must start with "+"', i + 1)
      section.addLines.push(line.slice(1))
      continue
    }
    if (section.op === 'delete') {
      throw invalid('a Delete File section takes no body lines', i + 1)
    }

    // Update section: hunk headers and hunk body lines.
    if (line === '@@' || line.startsWith('@@ ')) {
      section.hunks.push({ oldLines: [], newLines: [], changes: 0, startLine: i + 1 })
      continue
    }
    if (section.hunks.length === 0 && line.trim() === '') continue // before the first hunk
    const hunk = section.hunks[section.hunks.length - 1]
    if (hunk === undefined) throw invalid('hunk body line before a "@@" header', i + 1)
    if (line === '') {
      hunk.oldLines.push('')
      hunk.newLines.push('')
      continue
    }
    const prefix = line.charAt(0)
    const text = line.slice(1)
    if (prefix === ' ') {
      hunk.oldLines.push(text)
      hunk.newLines.push(text)
    } else if (prefix === '-') {
      hunk.oldLines.push(text)
      hunk.changes += 1
    } else if (prefix === '+') {
      hunk.newLines.push(text)
      hunk.changes += 1
    } else {
      throw invalid(`illegal line prefix inside a hunk (expected " ", "-" or "+")`, i + 1)
    }
  }

  if (!ended) throw invalid('patch is not closed by the exact line "*** End Patch"', lines.length)
  if (files.length === 0) {
    throw new PatchError('PATCH_EMPTY', 'the patch contains no file sections between Begin and End', null)
  }

  return { files: files }
}

/**
 * Apply a file's hunks to its current lines (builtin.md 应用语义): hunks run
 * in order, each match block must occur exactly once from the running anchor
 * (0 or several hits → PATCH_CONFLICT); an empty match block inserts at the
 * anchor. Pure — no I/O, no mutation of `lines`.
 */
export function applyPatchHunks(path: string, lines: string[], hunks: PatchHunk[]): string[] {
  const result = [...lines]
  let anchor = 0
  for (let k = 0; k < hunks.length; k += 1) {
    const hunk = hunks[k] ?? { oldLines: [], newLines: [] }
    if (hunk.oldLines.length === 0) {
      result.splice(anchor, 0, ...hunk.newLines)
      anchor += hunk.newLines.length
      continue
    }
    const at = uniqueMatchIndex(result, hunk.oldLines, anchor)
    if (at === null) {
      throw new PatchError(
        'PATCH_CONFLICT',
        `hunk ${k + 1} of ${path}: the match block does not occur exactly once after the anchor`,
        null,
      )
    }
    result.splice(at, hunk.oldLines.length, ...hunk.newLines)
    anchor = at + hunk.newLines.length
  }
  return result
}

/** First index of `needle` in `haystack[from:]` when unique, else `null`. */
function uniqueMatchIndex(haystack: string[], needle: string[], from: number): number | null {
  let found: number | null = null
  for (let i = from; i + needle.length <= haystack.length; i += 1) {
    let matches = true
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matches = false
        break
      }
    }
    if (matches) {
      if (found !== null) return null
      found = i
    }
  }
  return found
}

/** Join content lines back to file text: newline-terminated when non-empty. */
function joinContent(lines: string[]): string {
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** Byte budget of one patch (builtin.md: ≤ 1_048_576 bytes → INVALID_INPUT). */
const MAX_PATCH_BYTES = 1_048_576

export const applyPatchInputSchema = z.strictObject({
  patch: z.string().refine((value) => byteLength(value) <= MAX_PATCH_BYTES, {
    message: `patch exceeds the ${MAX_PATCH_BYTES} UTF-8 byte limit`,
  }),
})

export type ApplyPatchInput = z.infer<typeof applyPatchInputSchema>

const STATUS = { add: 'added', update: 'modified', delete: 'removed' } as const

/** One validated file plan: everything known before any byte is written. */
interface FilePlan {
  op: PatchFileOp['op']
  root: string
  path: string
  before: string | null
  after: string
}

async function executeApplyPatch(input: ApplyPatchInput, ctx: ToolContext): Promise<ToolResult> {
  let parsed: ParsedPatch
  try {
    parsed = parsePatch(input.patch)
  } catch (error) {
    if (error instanceof PatchError) return toolError(error.code, error.message)
    throw error
  }
  if (parsed.files.length === 0) {
    return toolError(APPLY_PATCH_ERROR_CODES.empty, 'the patch contains no file sections')
  }

  // Phase 1 — validate every file section; any failure writes nothing.
  const plans: FilePlan[] = []
  for (const file of parsed.files) {
    const resolved = await resolvePath(ctx, file.path)
    if ('ok' in resolved) return resolved
    const { root, path } = resolved

    let stat
    try {
      stat = await ctx.ports.fs.stat(root, path)
    } catch (error) {
      const mapped = toToolResult(error, file.path, { code: APPLY_PATCH_ERROR_CODES.notFound, noun: 'file' })
      if (mapped !== undefined) return mapped
      throw error
    }

    if (file.op === 'add') {
      if (stat !== null) {
        return toolError(APPLY_PATCH_ERROR_CODES.alreadyExists, `cannot add, path already exists: ${file.path}`)
      }
      plans.push({ op: file.op, root, path, before: null, after: joinContent(file.hunks[0]?.newLines ?? []) })
      continue
    }

    if (stat === null) {
      return toolError(APPLY_PATCH_ERROR_CODES.notFound, `no such file: ${file.path}`)
    }
    if (stat.kind !== 'file') return toolError('PATH_NOT_A_FILE', `not a file: ${file.path}`)

    let before = ''
    try {
      const read = await ctx.ports.fs.readFile(root, path)
      before = read.binary ? '' : read.content
    } catch (error) {
      const mapped = toToolResult(error, file.path, { code: APPLY_PATCH_ERROR_CODES.notFound, noun: 'file' })
      if (mapped !== undefined) return mapped
      throw error
    }

    // 读状态检查〔2026-12-04 补〕: every Update/Delete target passes the same
    // stale-edit guard as edit-file (builtin.md 〔2026-12-04 补〕, card C9).
    // Phase 1 duty — one refused file writes nothing. Absent map (fakes,
    // direct-tool tests) leaves the pre-guard behavior.
    if (ctx.readState !== undefined) {
      const refusal = checkReadState({
        path: file.path,
        state: ctx.readState.get(readStateKey(root, path)),
        currentSha256: sha256Of(before),
        requireFullView: true,
      })
      if (refusal !== undefined) return toolError(refusal.code, refusal.message)
    }

    if (file.op === 'delete') {
      plans.push({ op: file.op, root, path, before, after: '' })
      continue
    }

    let afterLines: string[]
    try {
      afterLines = applyPatchHunks(file.path, splitLines(before), file.hunks)
    } catch (error) {
      if (error instanceof PatchError) return toolError(error.code, error.message)
      throw error
    }
    plans.push({ op: file.op, root, path, before, after: joinContent(afterLines) })
  }

  // Phase 2 — write everything; a port failure aborts the remaining writes.
  for (const plan of plans) {
    try {
      if (plan.op === 'delete') await ctx.ports.fs.remove(plan.root, plan.path)
      else await ctx.ports.fs.writeFile(plan.root, plan.path, plan.after)
    } catch (error) {
      const mapped = toToolResult(error, plan.path, { code: APPLY_PATCH_ERROR_CODES.notFound, noun: 'file' })
      if (mapped !== undefined) return mapped
      throw error
    }
  }

  // 读状态刷新〔2026-12-04 补〕: the patch's own results become the new read
  // state of every Add/Update target, so a follow-up patch on the same file
  // needs no re-read. Delete targets no longer exist — they record nothing
  // (a later read of them fails with FILE_NOT_FOUND anyway).
  if (ctx.readState !== undefined) {
    for (const plan of plans) {
      if (plan.op === 'delete') continue
      ctx.readState.record(
        readStateKey(plan.root, plan.path),
        await fullViewDraft(ctx, plan.root, plan.path, plan.after, false),
      )
    }
  }

  let totalAdded = 0
  let totalRemoved = 0
  const diffParts: string[] = []
  const files = plans.map((plan) => {
    const oldLines = plan.before === null ? [] : splitLines(plan.before)
    const newLines = plan.op === 'delete' ? [] : splitLines(plan.after)
    const label = plan.op === 'add' ? '/dev/null' : `a/${plan.path}`
    const diff = buildUnifiedDiff(label, plan.path, oldLines, newLines)
    totalAdded += diff.addedLines
    totalRemoved += diff.removedLines
    if (diff.text !== '') diffParts.push(diff.text)
    return {
      path: plan.path,
      status: STATUS[plan.op],
      addedLines: diff.addedLines,
      removedLines: diff.removedLines,
      diff: diff.text,
    }
  })
  return toolOutput({
    files,
    addedLines: totalAdded,
    removedLines: totalRemoved,
    diff: diffParts.join('\n'),
  })
}

/**
 * The apply-patch tool: capability write+workspace (builtin.md 清单, plan
 * §3.4 判定表 row `write workspace`). Registration in the composition root is
 * a later card's job.
 */
export function createApplyPatchTool(): Tool<ApplyPatchInput> {
  return {
    name: 'apply-patch',
    description: 'Apply one patch that creates, updates or deletes several workspace files atomically.',
    inputSchema: applyPatchInputSchema,
    capability: { effect: 'write', scope: 'workspace' },
    execute: executeApplyPatch,
    target: () => 'patch',
    targets: (input) => {
      try {
        return parsePatch(input.patch).files.map((file) => file.path)
      } catch {
        return [] // execute reports the parse error; nothing to baseline
      }
    },
    summarize: (output) => {
      const record = asRecord(output)
      const files = Array.isArray(record.files) ? record.files.length : 0
      const added = typeof record.addedLines === 'number' ? record.addedLines : 0
      const removed = typeof record.removedLines === 'number' ? record.removedLines : 0
      return `applied patch (+${added} −${removed}, ${files} files)`
    },
  }
}
