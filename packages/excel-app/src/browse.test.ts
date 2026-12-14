import { describe, expect, it } from 'vitest'
import {
  ROOT_DIR,
  WORKBOOK_CAP,
  ancestorsOf,
  dirName,
  emptyPickerData,
  joinDir,
  listDirectory,
  listFolders,
  parentOf,
  searchWorkbooks,
  withDirectory,
  workbookSize,
  type PickerData,
} from './browse.js'
import { parseDirectoryNames } from './parse.js'

/** Spec E22: workbooks `a.xlsx`, `notes/t.xlsx`, `notes/deep/u.xlsx`; listed folders `data`, `notes`, `notes/deep`. */
function e22Data(): PickerData {
  let data = emptyPickerData()
  data = {
    ...data,
    workbooks: [{ path: 'a.xlsx', size: 100 }, { path: 'notes/deep/u.xlsx' }, { path: 'notes/t.xlsx', size: 200 }],
  }
  data = withDirectory(data, ROOT_DIR, ['data', 'notes'])
  data = withDirectory(data, 'notes', ['deep'])
  return data
}

describe('file picker data (spec E22)', () => {
  it('exposes the workspace root and the workbook cap', () => {
    expect(ROOT_DIR).toBe('')
    expect(WORKBOOK_CAP).toBe(500)
  })

  it('remembers the listed directories, name-sorted', () => {
    const data = e22Data()
    expect(data.dirs['']).toEqual(['data', 'notes'])
    expect(data.dirs['notes']).toEqual(['deep'])
    expect(data.dirs['data']).toBeUndefined()
  })

  it('listDirectory at the root: folders first with their workbook counts, then the direct files', () => {
    expect(listDirectory(e22Data(), ROOT_DIR)).toEqual([
      { key: 'dir:data', kind: 'directory', name: 'data', path: 'data', count: 0 },
      { key: 'dir:notes', kind: 'directory', name: 'notes', path: 'notes', count: 2 },
      { key: 'file:a.xlsx', kind: 'file', name: 'a.xlsx', path: 'a.xlsx', size: 100, dir: null },
    ])
  })

  it('listDirectory inside notes: the direct folder and file, not the deeper workbook', () => {
    const rows = listDirectory(e22Data(), 'notes')
    expect(rows).toEqual([
      { key: 'dir:notes/deep', kind: 'directory', name: 'deep', path: 'notes/deep', count: 1 },
      { key: 'file:notes/t.xlsx', kind: 'file', name: 't.xlsx', path: 'notes/t.xlsx', size: 200, dir: null },
    ])
    expect(rows.some(row => row.path === 'notes/deep/u.xlsx')).toBe(false)
  })

  it('listDirectory sorts folders and files by name', () => {
    let data = emptyPickerData()
    data = {
      ...data,
      workbooks: [{ path: 'b.xlsx' }, { path: 'a.xlsx' }],
    }
    data = withDirectory(data, ROOT_DIR, ['zeta', 'alpha'])
    const rows = listDirectory(data, ROOT_DIR)
    expect(rows.map(row => row.name)).toEqual(['alpha', 'zeta', 'a.xlsx', 'b.xlsx'])
  })

  it('listFolders keeps the folder rows only, with their workbook counts (spec R33)', () => {
    expect(listFolders(e22Data(), ROOT_DIR)).toEqual([
      { key: 'dir:data', kind: 'directory', name: 'data', path: 'data', count: 0 },
      { key: 'dir:notes', kind: 'directory', name: 'notes', path: 'notes', count: 2 },
    ])
    expect(listFolders(e22Data(), 'notes').map(row => row.name)).toEqual(['deep'])
    expect(listFolders(e22Data(), 'notes/deep')).toEqual([])
  })

  it('searchWorkbooks matches the path case-insensitively and shows the containing folder (E22)', () => {
    expect(searchWorkbooks(e22Data(), 'T.X')).toEqual([
      { key: 'file:notes/t.xlsx', kind: 'file', name: 't.xlsx', path: 'notes/t.xlsx', size: 200, dir: 'notes' },
    ])
  })

  it('searchWorkbooks gives a root file a null directory and sorts matches by name', () => {
    const rows = searchWorkbooks(e22Data(), 'xlsx')
    expect(rows.map(row => row.name)).toEqual(['a.xlsx', 't.xlsx', 'u.xlsx'])
    const root = searchWorkbooks(e22Data(), 'A.XL')
    expect(root).toEqual([
      { key: 'file:a.xlsx', kind: 'file', name: 'a.xlsx', path: 'a.xlsx', size: 100, dir: null },
    ])
  })

  it('workbookSize reads the seeded entry and null otherwise', () => {
    const data = e22Data()
    expect(workbookSize(data, 'a.xlsx')).toBe(100)
    expect(workbookSize(data, 'notes/t.xlsx')).toBe(200)
    expect(workbookSize(data, 'notes/deep/u.xlsx')).toBeNull()
    expect(workbookSize(data, 'missing.xlsx')).toBeNull()
  })
})

describe('directory picker paths (spec E25)', () => {
  it('joinDir builds nested folder paths', () => {
    expect(joinDir(ROOT_DIR, 'notes')).toBe('notes')
    expect(joinDir('data', '2026')).toBe('data/2026')
    expect(joinDir(joinDir('data/2026', 'q1'), 'x')).toBe('data/2026/q1/x')
  })

  it('parentOf splits one level and null at the root', () => {
    expect(parentOf('')).toBeNull()
    expect(parentOf('notes')).toBe('')
    expect(parentOf('data/2026/q1')).toBe('data/2026')
  })

  it('dirName returns the last segment', () => {
    expect(dirName('')).toBe('')
    expect(dirName('notes')).toBe('notes')
    expect(dirName('notes/deep')).toBe('deep')
  })

  it('ancestorsOf lists the crumb trail including the root', () => {
    expect(ancestorsOf('')).toEqual([''])
    expect(ancestorsOf('data/2026/q1')).toEqual(['', 'data', 'data/2026', 'data/2026/q1'])
  })
})

describe('picker data helpers', () => {
  it('emptyPickerData seeds the empty model', () => {
    expect(emptyPickerData()).toEqual({ workbooks: [], dirs: {}, capped: false })
    expect(emptyPickerData(true)).toEqual({ workbooks: [], dirs: {}, capped: true })
  })

  it('withDirectory returns new data without mutating the input', () => {
    const before = emptyPickerData()
    const after = withDirectory(before, 'notes', ['deep'])
    expect(after.dirs).toEqual({ notes: ['deep'] })
    expect(before.dirs).toEqual({})
    expect(after).not.toBe(before)
    expect(after.dirs).not.toBe(before.dirs)
    expect(after.workbooks).toEqual(before.workbooks)
    expect(after.capped).toBe(false)
  })

  it('withDirectory stores the names sorted and replaces a previous listing', () => {
    let data = emptyPickerData()
    data = withDirectory(data, '', ['notes', 'data'])
    expect(data.dirs['']).toEqual(['data', 'notes'])
    data = withDirectory(data, '', ['only'])
    expect(data.dirs['']).toEqual(['only'])
  })
})

describe('parseDirectoryNames (browse {kind:"directory"} result)', () => {
  it('collects the last segment of every directory entry, skipping files', () => {
    expect(
      parseDirectoryNames({
        entries: [
          { path: 'notes', kind: 'directory' },
          { path: 'data', kind: 'directory' },
          { path: 'a.xlsx', kind: 'file' },
        ],
      }),
    ).toEqual(['notes', 'data'])
    expect(parseDirectoryNames({ entries: [{ path: 'a/b', kind: 'directory' }] })).toEqual(['b'])
    expect(parseDirectoryNames({ entries: [{ path: 'a.xlsx', kind: 'file' }] })).toEqual([])
  })

  it('returns null for a wrong shape', () => {
    expect(parseDirectoryNames(null)).toBeNull()
    expect(parseDirectoryNames('nope')).toBeNull()
    expect(parseDirectoryNames({})).toBeNull()
    expect(parseDirectoryNames({ entries: 'nope' })).toBeNull()
    expect(parseDirectoryNames({ entries: [42] })).toBeNull()
    expect(parseDirectoryNames({ entries: [{ kind: 'directory' }] })).toBeNull()
  })
})
