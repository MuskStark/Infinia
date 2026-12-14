/**
 * Workspace browsing for the wizard (specs/excel/SPEC.md 接口 `browse`,
 * example E15, card R6.2a): list `.xlsx` files recursively or direct child
 * directories, skipping dot entries and `node_modules`, capped at 500 entries
 * and 8 levels of depth. Paths are workspace-relative and `/`-separated.
 */

import type { FsEntry, FileStat, FsPort } from '@infinia/v2-protocol'

import { ExcelError, mapPortError } from './error.js'

/** Browse result: workspace-relative paths, files with their size. */
export interface BrowseResult {
  entries: { path: string; kind: 'file' | 'directory'; size?: number }[]
}

/** Options of `browseWorkspace` (接口 table): path defaults to the root. */
export interface BrowseOptions {
  path?: string
  kind?: 'workbook' | 'directory'
}

const MAX_ENTRIES = 500
const MAX_DEPTH = 8

/** Dot-prefixed entries and `node_modules` are never listed (接口 `browse`). */
function skipName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules'
}

async function listChildren(fs: FsPort, root: string, dir: string): Promise<FsEntry[]> {
  try {
    return await fs.listDir(root, dir)
  } catch (error) {
    mapPortError(error)
  }
}

/** Depth-first `.xlsx` collection, stopping silently at the 500-entry cap. */
async function collectWorkbooks(
  fs: FsPort,
  root: string,
  dir: string,
  rel: string,
  depth: number,
  out: BrowseResult['entries'],
): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_ENTRIES) return
  for (const child of await listChildren(fs, root, dir)) {
    if (out.length >= MAX_ENTRIES) return
    if (skipName(child.name)) continue
    const childRel = rel === '.' ? child.name : `${rel}/${child.name}`
    if (child.kind === 'directory') {
      // `childRel` is both the port-relative directory and the display path.
      // The root is the literal relative path, never an empty string: an
      // empty prefix would turn the child into an absolute path that the
      // port's containment check rejects.
      await collectWorkbooks(fs, root, childRel, childRel, depth + 1, out)
    } else if (child.kind === 'file' && child.name.toLowerCase().endsWith('.xlsx')) {
      out.push(child.size === undefined ? { path: childRel, kind: 'file' } : { path: childRel, kind: 'file', size: child.size })
    }
  }
}

/**
 * Browse the workspace (接口 `browse`, E15): `kind: 'workbook'` (default)
 * lists `.xlsx` files recursively under `path`; `kind: 'directory'` lists its
 * direct child directories. Missing paths are `NOT_FOUND`, out-of-root paths
 * come back as `PATH_OUTSIDE_ROOT` from the port.
 */
export async function browseWorkspace(
  fs: FsPort,
  root: string,
  options?: BrowseOptions,
): Promise<BrowseResult> {
  const base = options?.path ?? '.'
  let normalized: string
  try {
    normalized = await fs.normalize(root, base)
  } catch (error) {
    mapPortError(error)
  }
  let stat: FileStat | null
  try {
    stat = await fs.stat(root, normalized)
  } catch (error) {
    mapPortError(error)
  }
  if (stat === null) throw new ExcelError('NOT_FOUND', `path not found: ${base}`)
  const entries: BrowseResult['entries'] = []
  if (options?.kind === 'directory') {
    const prefix = normalized === '.' ? '' : `${normalized}/`
    for (const child of await listChildren(fs, root, normalized)) {
      if (child.kind !== 'directory' || skipName(child.name)) continue
      entries.push({ path: `${prefix}${child.name}`, kind: 'directory' })
    }
  } else {
    await collectWorkbooks(fs, root, normalized, normalized, 1, entries)
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { entries }
}
