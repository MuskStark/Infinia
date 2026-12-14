/// <reference types="node" />

import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AdapterError } from '../errors.js'
import { createNodeFsPort } from './fs-port.js'

/**
 * `FsPort.remove` and symbolic links (〔2026-12-13 补 · 代码审查〕): paths
 * are validated with real links (so `..`, absolute paths and links cannot
 * escape the root), but removing a symbolic link removes THE LINK — never
 * the directory tree it points at, inside the root or outside it.
 */
let root: string
let outside: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'infinia-fs-remove-'))
  outside = mkdtempSync(join(tmpdir(), 'infinia-fs-remove-outside-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

const port = createNodeFsPort()

describe('FsPort.remove — symbolic links', () => {
  it('removes only the link when it points at a directory inside the root', async () => {
    mkdirSync(join(root, 'real'), { recursive: true })
    writeFileSync(join(root, 'real', 'keep.txt'), 'keep')
    symlinkSync(join(root, 'real'), join(root, 'alias'))

    await port.remove(root, 'alias')

    expect(readFileSync(join(root, 'real', 'keep.txt'), 'utf8')).toBe('keep')
    let linkGone = false
    try {
      readFileSync(join(root, 'alias', 'keep.txt'))
    } catch {
      linkGone = true
    }
    expect(linkGone).toBe(true)
  })

  it('removes only the link when it points outside the root, leaving the target untouched', async () => {
    mkdirSync(join(outside, 'victim'), { recursive: true })
    writeFileSync(join(outside, 'victim', 'precious.txt'), 'precious')
    symlinkSync(join(outside, 'victim'), join(root, 'escape'))

    await port.remove(root, 'escape')

    expect(readFileSync(join(outside, 'victim', 'precious.txt'), 'utf8')).toBe('precious')
    await expect(port.stat(root, 'escape')).resolves.toBeNull()
  })

  it('removes a dangling link and keeps refusing a path THROUGH it', async () => {
    symlinkSync(join(outside, 'missing'), join(root, 'dangling'))
    await port.remove(root, 'dangling')
    await expect(port.stat(root, 'dangling')).resolves.toBeNull()

    mkdirSync(join(outside, 'dir'))
    writeFileSync(join(outside, 'dir', 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'dir'), join(root, 'linkdir'))
    await expect(port.remove(root, 'linkdir/secret.txt')).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
    expect(readFileSync(join(outside, 'dir', 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('still removes an ordinary file and an ordinary directory tree', async () => {
    writeFileSync(join(root, 'file.txt'), 'x')
    await port.remove(root, 'file.txt')
    await expect(port.stat(root, 'file.txt')).resolves.toBeNull()

    mkdirSync(join(root, 'tree', 'inner'), { recursive: true })
    writeFileSync(join(root, 'tree', 'inner', 'leaf.txt'), 'leaf')
    await port.remove(root, 'tree')
    await expect(port.stat(root, 'tree')).resolves.toBeNull()
  })

  it('still refuses the root, escapes and missing paths', async () => {
    await expect(port.remove(root, '.')).rejects.toMatchObject({ code: 'IS_DIRECTORY' })
    await expect(port.remove(root, '..')).rejects.toBeInstanceOf(AdapterError)
    await expect(port.remove(root, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
