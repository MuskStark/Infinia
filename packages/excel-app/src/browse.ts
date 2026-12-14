import type { WorkbookEntry } from './types.js'

/** Pure model of the file and directory pickers (specs/excel R30, R33; examples E22, E25).
 * No React and no I/O: the components feed `browse` results in and render the rows out. */

/** Picker directory paths: '' is the workspace root; 'notes/deep' a nested folder. */
export const ROOT_DIR = ''

/** The workbook list the `browse` tool returns is capped at this many entries. */
export const WORKBOOK_CAP = 500

export interface PickerData {
  /** Every workbook `browse` listed, path-sorted. */
  workbooks: WorkbookEntry[]
  /** Folder path → names of its direct subfolders, name-sorted. Only folders that were listed. */
  dirs: Record<string, string[]>
  /** The workbook list reached the 500-entry cap, so it may be incomplete. */
  capped: boolean
}

export interface DirectoryRow {
  key: string
  kind: 'directory'
  name: string
  path: string
  /** Workbooks under the folder, at any depth. */
  count: number
}

export interface FileRow {
  key: string
  kind: 'file'
  name: string
  path: string
  size: number | null
  /** The folder the file sits in ('' at the root); null when there is nothing to show. */
  dir: string | null
}

export type PickerRow = DirectoryRow | FileRow

const collator = new Intl.Collator('zh')

export function joinDir(parent: string, name: string): string {
  return parent === ROOT_DIR ? name : `${parent}/${name}`
}

export function parentOf(dir: string): string | null {
  if (dir === ROOT_DIR) return null
  const cut = dir.lastIndexOf('/')
  return cut === -1 ? ROOT_DIR : dir.slice(0, cut)
}

export function dirName(dir: string): string {
  if (dir === ROOT_DIR) return ROOT_DIR
  const cut = dir.lastIndexOf('/')
  return cut === -1 ? dir : dir.slice(cut + 1)
}

export function ancestorsOf(dir: string): string[] {
  const trail = [ROOT_DIR]
  if (dir === ROOT_DIR) return trail
  const segments = dir.split('/')
  for (let index = 1; index <= segments.length; index++) {
    trail.push(segments.slice(0, index).join('/'))
  }
  return trail
}

/** Last path segment of a workbook path. */
function fileName(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? path : path.slice(cut + 1)
}

/** True when `path` is inside `dir` (at any depth); everything is inside the root. */
function under(path: string, dir: string): boolean {
  return dir === ROOT_DIR || path.startsWith(`${dir}/`)
}

function fileRow(entry: WorkbookEntry, dir: string | null): FileRow {
  return {
    key: `file:${entry.path}`,
    kind: 'file',
    name: fileName(entry.path),
    path: entry.path,
    size: entry.size === undefined ? null : entry.size,
    dir,
  }
}

export function workbookSize(data: PickerData, path: string): number | null {
  const entry = data.workbooks.find(candidate => candidate.path === path)
  if (entry === undefined || entry.size === undefined) return null
  return entry.size
}

/** Folders first (each with the number of workbooks under it, at any depth), then the
 * workbooks directly in the folder. Names sorted with `new Intl.Collator('zh')`. */
export function listDirectory(data: PickerData, dir: string): PickerRow[] {
  const rows: PickerRow[] = []
  const folders = (data.dirs[dir] ?? [])
    .map(name => ({ name, path: joinDir(dir, name) }))
    .sort((a, b) => collator.compare(a.name, b.name))
  for (const folder of folders) {
    const count = data.workbooks.filter(entry => under(entry.path, folder.path)).length
    rows.push({ key: `dir:${folder.path}`, kind: 'directory', name: folder.name, path: folder.path, count })
  }
  const files = data.workbooks
    .filter(entry => parentOf(entry.path) === dir)
    .map(entry => fileRow(entry, null))
    .sort((a, b) => collator.compare(a.name, b.name))
  rows.push(...files)
  return rows
}

/** Only the subfolders of `listDirectory`: what the directory picker lists. */
export function listFolders(data: PickerData, dir: string): DirectoryRow[] {
  return listDirectory(data, dir).filter((row): row is DirectoryRow => row.kind === 'directory')
}

/** Every workbook whose path contains the trimmed query, case-insensitively; `dir` is its
 * parent folder (null at the root). No request is involved. */
export function searchWorkbooks(data: PickerData, query: string): PickerRow[] {
  const needle = query.trim().toLowerCase()
  return data.workbooks
    .filter(entry => entry.path.toLowerCase().includes(needle))
    .map(entry => {
      const parent = parentOf(entry.path)
      return fileRow(entry, parent === ROOT_DIR ? null : parent)
    })
    .sort((a, b) => collator.compare(a.name, b.name))
}

/** Immutable: remember the subfolder names of `dir`. */
export function withDirectory(data: PickerData, dir: string, names: string[]): PickerData {
  return { ...data, dirs: { ...data.dirs, [dir]: [...names].sort((a, b) => collator.compare(a, b)) } }
}

export function emptyPickerData(capped = false): PickerData {
  return { workbooks: [], dirs: {}, capped }
}
