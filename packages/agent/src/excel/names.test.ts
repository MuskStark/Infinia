import { describe, expect, it } from 'vitest'

import { buildFileName, defaultOutputDir, sanitiseSegment, sourceBaseName } from './names.js'

describe('segment sanitising (R5)', () => {
  it('replaces forbidden characters first, then trims leading and trailing dots and spaces', () => {
    expect(sanitiseSegment('../../evil', 120)).toBe('_.._evil')
    expect(sanitiseSegment('a:b*c', 120)).toBe('a_b_c')
    expect(sanitiseSegment('.hidden', 120)).toBe('hidden')
  })

  it('trims trailing dots and spaces, and leading spaces', () => {
    expect(sanitiseSegment('name. ', 120)).toBe('name')
    expect(sanitiseSegment('  padded', 120)).toBe('padded')
  })

  it('falls back to _ when the result is empty', () => {
    expect(sanitiseSegment('', 120)).toBe('_')
    expect(sanitiseSegment(' . ', 120)).toBe('_')
    expect(sanitiseSegment('...', 120)).toBe('_')
  })

  it('cuts to the segment limit', () => {
    expect(sanitiseSegment('x'.repeat(130), 120)).toHaveLength(120)
    expect(sanitiseSegment('x'.repeat(130), 80)).toHaveLength(80)
  })

  it('replaces control characters', () => {
    expect(sanitiseSegment('a\u0007b\u009fc', 120)).toBe('a_b_c')
  })
})

describe('file names (R4)', () => {
  it('joins prefix and body', () => {
    expect(buildFileName('q1', 'orders_East')).toBe('q1_orders_East.xlsx')
    expect(buildFileName('', 'orders_East')).toBe('orders_East.xlsx')
  })

  it('cuts the middle segment until the whole name fits in 200 UTF-8 bytes', () => {
    // 'p_' + n×'k' + '.xlsx' is 7 + n bytes; the largest fitting n is 193.
    expect(buildFileName('p', 'k'.repeat(210))).toBe(`p_${'k'.repeat(193)}.xlsx`)
    expect(new TextEncoder().encode(buildFileName('p', 'k'.repeat(210))).byteLength).toBe(200)
    // Two-byte code points: the cap counts bytes, not characters.
    const name = buildFileName('p', `é${'k'.repeat(200)}`)
    expect(new TextEncoder().encode(name).byteLength).toBeLessThanOrEqual(200)
    expect(name.startsWith('p_é')).toBe(true)
  })

  it('derives the sanitised 80-cap source base', () => {
    expect(sourceBaseName('orders.xlsx')).toBe('orders')
    expect(sourceBaseName('deep/dir/my.book.xlsx')).toBe('my.book')
    // Underscores left by the replacement are not dots: they survive.
    expect(sourceBaseName('a<b>.xlsx')).toBe('a_b_')
  })
})

describe('default output dir (R3)', () => {
  it('puts split/<base>/ next to a top-level source', () => {
    expect(defaultOutputDir('orders.xlsx')).toBe('split/orders/')
  })

  it('puts split/<base>/ next to a nested source', () => {
    expect(defaultOutputDir('a/b/c.xlsx')).toBe('a/b/split/c/')
  })

  it('sanitises the source base like a file-name segment', () => {
    expect(defaultOutputDir('a<b>.xlsx')).toBe('split/a_b_/')
  })
})
