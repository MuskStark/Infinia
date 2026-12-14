import { describe, expect, it } from 'vitest'

import { strToU8 } from 'fflate'

import type { FsPort } from '@infinia/v2-protocol'

import { FakeBytesFs } from './testing/fake-fs.js'
import { browseWorkspace } from './index.js'

const ROOT = '/tmp/excel'

function seededFs(): FakeBytesFs {
  const fs = new FakeBytesFs()
  fs.seedBytes(ROOT, 'a.xlsx', strToU8('workbook-bytes'))
  fs.seedBytes(ROOT, 'notes/t.xlsx', strToU8('nested-workbook'))
  fs.seedBytes(ROOT, 'notes/readme.md', strToU8('not a workbook'))
  fs.seedBytes(ROOT, '.hidden/x.xlsx', strToU8('hidden'))
  fs.seedBytes(ROOT, 'node_modules/y/x.xlsx', strToU8('dep'))
  fs.seedDir(ROOT, 'empty-dir')
  return fs
}

describe('browseWorkspace (E15)', () => {
  it('lists workspace workbooks recursively, skipping hidden and node_modules', async () => {
    const result = await browseWorkspace(seededFs(), ROOT)
    expect(result.entries).toEqual([
      { path: 'a.xlsx', kind: 'file', size: 'workbook-bytes'.length },
      { path: 'notes/t.xlsx', kind: 'file', size: 'nested-workbook'.length },
    ])
  })

  it('never passes an absolute path to the port when descending from the root', async () => {
    // The real port rejects any path that is not root-relative, so a display
    // path must never leak into a port call (regression: a child of the root
    // was handed to the port as '/<child>').
    const inner = seededFs()
    const strict = new Proxy<FsPort>(inner, {
      apply(target, thisArgument, argumentsList) {
        for (const argument of Array.from(argumentsList).slice(1)) {
          if (typeof argument === 'string' && argument.startsWith('/')) {
            throw new Error(`absolute path reached the port: ${argument}`)
          }
        }
        const method = target as unknown as (...args: unknown[]) => unknown
        return Reflect.apply(method, thisArgument, argumentsList)
      },
    })
    const result = await browseWorkspace(strict, ROOT)
    expect(result.entries.map((entry) => entry.path)).toEqual(['a.xlsx', 'notes/t.xlsx'])
  })

  it('directory mode lists direct child directories only', async () => {
    const result = await browseWorkspace(seededFs(), ROOT, { kind: 'directory' })
    expect(result.entries.map((entry) => entry.path).sort()).toEqual(['empty-dir', 'notes'])
    expect(result.entries.every((entry) => entry.size === undefined)).toBe(true)
  })

  it('honours a path option and maps port failures', async () => {
    const fs = seededFs()
    const nested = await browseWorkspace(fs, ROOT, { path: 'notes' })
    expect(nested.entries.map((entry) => entry.path)).toEqual(['notes/t.xlsx'])
    await expect(browseWorkspace(fs, ROOT, { path: 'missing' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
    await expect(browseWorkspace(fs, ROOT, { path: '../outside' })).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
  })
})
