import { z } from 'zod'

import type { FsEntry } from '@infinia/v2-protocol'

import type { Tool, ToolContext, ToolResult } from '../../types.js'
import { asRecord, clampInt, resolvePath, toToolResult, toolError, toolOutput } from '../internal/paths.js'

/**
 * list-dir (card R1.9, specs/tools/builtin.md): list a workspace directory,
 * recursing `depth` levels and flattening the result. Directories come before
 * files at each level, both name-sorted; entries carry workspace-relative
 * `path` fields. All traversal goes through `FsPort.listDir` — no direct
 * filesystem access.
 */

/** Depth bounds (builtin.md: 1–5, out-of-range takes the boundary). */
const MAX_DEPTH = 5
/** Entry cap; a larger tree is cut to this and flagged (builtin.md). */
const MAX_ENTRIES = 1000

export const listDirInputSchema = z.strictObject({
  /** Directory to list; defaults to the workspace root. */
  dir: z.string().default('.'),
  /** Recursion depth; clamped into 1–5 (builtin.md 超界取边界值). */
  depth: z.number().int().default(1),
})

export type ListDirInput = z.infer<typeof listDirInputSchema>

/** Common wrong-field-name spellings, renamed to `dir` before validation (SPEC.md R19). */
const LIST_DIR_ALIASES = { path: 'dir', directory: 'dir', dir_path: 'dir' } as const

/** One flattened entry (builtin.md): `file` rows carry sizeBytes, `dir` rows childCount. */
export interface DirectoryEntry {
  name: string
  kind: 'dir' | 'file'
  path: string
  childCount?: number
  sizeBytes?: number
}

function byName(a: FsEntry, b: FsEntry): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

async function executeListDir(input: ListDirInput, ctx: ToolContext): Promise<ToolResult> {
  const resolved = await resolvePath(ctx, input.dir)
  if ('ok' in resolved) return resolved

  try {
    const stat = await ctx.ports.fs.stat(resolved.root, resolved.path)
    if (stat === null) return toolError('DIR_NOT_FOUND', `no such directory: ${input.dir}`)
    if (stat.kind !== 'directory') return toolError('PATH_NOT_A_FILE', `not a directory: ${input.dir}`)
  } catch (error) {
    const mapped = toToolResult(error, input.dir, { code: 'DIR_NOT_FOUND', noun: 'directory' })
    if (mapped !== undefined) return mapped
    throw error
  }

  const maxDepth = clampInt(input.depth, 1, MAX_DEPTH)
  const entries: DirectoryEntry[] = []
  let truncated = false

  const childCountOf = async (rel: string): Promise<number> => {
    const children = await ctx.ports.fs.listDir(resolved.root, rel)
    return children.length
  }

  const walk = async (rel: string, depth: number): Promise<void> => {
    const list = await ctx.ports.fs.listDir(resolved.root, rel)
    const dirs = list.filter((entry) => entry.kind === 'directory').sort(byName)
    const files = list.filter((entry) => entry.kind === 'file').sort(byName)
    for (const dir of dirs) {
      if (entries.length >= MAX_ENTRIES) {
        truncated = true
        return
      }
      const childRel = rel === '.' ? dir.name : `${rel}/${dir.name}`
      entries.push({ name: dir.name, kind: 'dir', path: childRel, childCount: await childCountOf(childRel) })
      if (depth < maxDepth) await walk(childRel, depth + 1)
    }
    for (const file of files) {
      if (entries.length >= MAX_ENTRIES) {
        truncated = true
        return
      }
      const childRel = rel === '.' ? file.name : `${rel}/${file.name}`
      entries.push({ name: file.name, kind: 'file', path: childRel, sizeBytes: file.size ?? 0 })
    }
  }

  try {
    await walk(resolved.path, 1)
  } catch (error) {
    const mapped = toToolResult(error, input.dir, { code: 'DIR_NOT_FOUND', noun: 'directory' })
    if (mapped !== undefined) return mapped
    throw error
  }

  return toolOutput({ dir: input.dir, entries, truncated })
}

/**
 * The list-dir tool: capability read+workspace (builtin.md 清单, plan §3.4
 * 判定表 row `read workspace`).
 */
export function createListDirTool(): Tool<ListDirInput> {
  return {
    name: 'list-dir',
    description: "List a workspace directory's entries (files and subdirectories).",
    inputSchema: listDirInputSchema,
    aliases: LIST_DIR_ALIASES,
    capability: { effect: 'read', scope: 'workspace' },
    concurrentSafe: () => true,
    execute: executeListDir,
    target: (input) => input.dir,
    summarize: (output) => {
      const record = asRecord(output)
      const dir = typeof record.dir === 'string' ? record.dir : '.'
      const list = Array.isArray(record.entries) ? record.entries : []
      return `listed ${dir} (${list.length} entries)`
    },
  }
}
