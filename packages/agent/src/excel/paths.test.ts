import { describe, expect, it } from 'vitest'

import { addressPath, callReachesOutside, displayPath, isAbsolutePath, lexicalPath, pathArgumentsOf } from './paths.js'

/**
 * S-23 R1 修订 / R37 (card R9.9, examples E31 / E32): the two path spellings
 * — project-relative and absolute — and the per-call rule that tells whether
 * a builtin call reaches outside the workspace.
 */

describe('isAbsolutePath', () => {
  it('POSIX paths and drive-letter paths are absolute', () => {
    for (const path of ['/data/book.xlsx', '/', 'C:\\data\\book.xlsx', 'C:/data/book.xlsx', 'C:\\']) {
      expect(isAbsolutePath(path)).toBe(true)
    }
  })

  it('everything else is not: relative, parent, home, UNC, drive-relative, URL, empty', () => {
    for (const path of [
      'orders.xlsx',
      '../outside/book.xlsx',
      './a.xlsx',
      '~/book.xlsx',
      '\\\\server\\share\\book.xlsx',
      '\\root-relative\\book.xlsx',
      'C:data\\book.xlsx',
      'C:',
      'file:///data/book.xlsx',
      '',
    ]) {
      expect(isAbsolutePath(path)).toBe(false)
    }
  })
})

describe('addressPath (R1 修订)', () => {
  it('a project-relative path stays as written', () => {
    expect(addressPath('notes/orders.xlsx')).toEqual({ absolute: false, path: 'notes/orders.xlsx' })
    expect(addressPath('../outside/book.xlsx')).toEqual({ absolute: false, path: '../outside/book.xlsx' })
  })

  it('an absolute path becomes the filesystem root plus a `/`-separated path under it', () => {
    expect(addressPath('/data/books/orders.xlsx')).toEqual({ absolute: true, root: '/', path: 'data/books/orders.xlsx' })
    expect(addressPath('C:\\books\\orders.xlsx')).toEqual({ absolute: true, root: 'C:\\', path: 'books/orders.xlsx' })
    expect(addressPath('C:/books/orders.xlsx')).toEqual({ absolute: true, root: 'C:/', path: 'books/orders.xlsx' })
    expect(addressPath('/')).toEqual({ absolute: true, root: '/', path: '' })
  })
})

describe('displayPath (the answer echoes the spelling the caller used)', () => {
  it('joins a root-relative engine path back under its root, with the root separator', () => {
    expect(displayPath(addressPath('/data/books/'), 'data/books/out/')).toBe('/data/books/out/')
    expect(displayPath(addressPath('C:\\books'), 'books/out')).toBe('C:\\books\\out')
    expect(displayPath(addressPath('C:/books'), 'books/out')).toBe('C:/books/out')
    expect(displayPath(addressPath('/'), 'data/out/')).toBe('/data/out/')
  })

  it('returns the engine path itself for a project-relative address', () => {
    expect(displayPath(addressPath('orders.xlsx'), 'split/orders/')).toBe('split/orders/')
  })
})

describe('lexicalPath (the default output directory keeps the caller\'s spelling)', () => {
  it('drops dot and empty segments and resolves .. lexically', () => {
    expect(lexicalPath('data/./books//orders.xlsx')).toBe('data/books/orders.xlsx')
    expect(lexicalPath('var/books/../books/orders.xlsx')).toBe('var/books/orders.xlsx')
    expect(lexicalPath('../../orders.xlsx')).toBe('orders.xlsx')
    expect(lexicalPath('orders.xlsx')).toBe('orders.xlsx')
  })
})

describe('pathArgumentsOf / callReachesOutside (R37)', () => {
  it('reads path, plan.source and outputDir of the tools that take paths; an absent field is undefined', () => {
    expect(pathArgumentsOf('analyze', { path: 'a.xlsx' })).toEqual(['a.xlsx'])
    expect(pathArgumentsOf('analyze', {})).toEqual([undefined])
    expect(pathArgumentsOf('estimate', { plan: { source: '/data/a.xlsx', by: { mode: 'sheet' } } })).toEqual(['/data/a.xlsx'])
    expect(pathArgumentsOf('split', { plan: { source: 'a.xlsx' }, outputDir: 'out/' })).toEqual(['a.xlsx', 'out/'])
    expect(pathArgumentsOf('split', { plan: { source: 'a.xlsx' } })).toEqual(['a.xlsx', undefined])
  })

  it('browse reads no outside path — its path is always workspace-relative', () => {
    expect(pathArgumentsOf('browse', { path: '/data' })).toEqual([])
    expect(callReachesOutside('browse', { path: '/data' })).toBe(false)
  })

  it('ignores unknown tools, non-object arguments and non-string fields', () => {
    expect(pathArgumentsOf('nope', { path: '/data' })).toEqual([])
    expect(callReachesOutside('analyze', '/data')).toBe(false)
    expect(callReachesOutside('analyze', { path: 7 })).toBe(false)
    expect(pathArgumentsOf('estimate', { plan: 'a.xlsx' })).toEqual([undefined])
    expect(callReachesOutside('estimate', { plan: '/data/a.xlsx' })).toBe(false)
  })

  it('a call reaches outside as soon as one of its paths is absolute (E32)', () => {
    expect(callReachesOutside('analyze', { path: 'orders.xlsx' })).toBe(false)
    expect(callReachesOutside('analyze', { path: '/data/orders.xlsx' })).toBe(true)
    expect(callReachesOutside('estimate', { plan: { source: 'orders.xlsx', by: { mode: 'sheet' } } })).toBe(false)
    expect(callReachesOutside('estimate', { plan: { source: '/data/orders.xlsx', by: { mode: 'sheet' } } })).toBe(true)
    expect(callReachesOutside('split', { plan: { source: 'orders.xlsx' }, outputDir: 'out/' })).toBe(false)
    expect(callReachesOutside('split', { plan: { source: '/data/orders.xlsx' }, outputDir: 'out/' })).toBe(true)
    expect(callReachesOutside('split', { plan: { source: 'orders.xlsx' }, outputDir: '/data/out/' })).toBe(true)
    expect(callReachesOutside('split', { plan: { source: 'orders.xlsx' } })).toBe(false)
  })
})
