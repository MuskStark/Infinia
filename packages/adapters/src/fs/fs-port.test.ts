/// <reference types="node" />

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createNodeFsPort } from './fs-port.js'

/**
 * Filesystem adapter tests (card R2.3): path traversal (`..`, absolute,
 * symbolic links) is rejected with `PATH_OUTSIDE_ROOT`, symlink cycles with
 * `PATH_CYCLE`, missing paths with `NOT_FOUND`; reads carry the `maxBytes`
 * truncation marker and binary detection; rename has rename(2) semantics.
 * Every test runs in a temp directory removed afterwards.
 */

let root = ''

beforeEach(() => {
  root = path.join(mkdtempSync(path.join(tmpdir(), 'infinia-fs-')), 'root')
  mkdirSync(root)
})

afterEach(() => {
  rmSync(path.dirname(root), { recursive: true, force: true })
})

const port = createNodeFsPort()

async function expectCode(run: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await run()
  } catch (err) {
    expect((err as { code?: unknown }).code).toBe(code)
    return
  }
  throw new Error(`expected an error with code ${code}`)
}

describe('path contract', () => {
  it('rejects `..` and absolute escapes with PATH_OUTSIDE_ROOT', async () => {
    writeFileSync(path.join(path.dirname(root), 'outside.txt'), 'secret')
    await expectCode(() => port.readFile(root, '../outside.txt'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.readFile(root, '/etc/hosts'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.writeFile(root, 'sub/../../escape.txt', 'x'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.rename(root, 'inside.txt', '../escape.txt'), 'PATH_OUTSIDE_ROOT')
  })

  it('rejects symbolic links resolving outside the root', async () => {
    writeFileSync(path.join(root, 'real.txt'), 'kept')
    const secret = path.join(path.dirname(root), 'secret.txt')
    writeFileSync(secret, 'secret')
    symlinkSync(secret, path.join(root, 'link-out.txt'))

    await expectCode(() => port.readFile(root, 'link-out.txt'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.normalize(root, 'link-out.txt'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.stat(root, 'link-out.txt'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.rename(root, 'link-out.txt', 'moved.txt'), 'PATH_OUTSIDE_ROOT')

    // A link inside the root that stays inside the root is fine.
    symlinkSync('real.txt', path.join(root, 'link-in.txt'))
    const read = await port.readFile(root, 'link-in.txt')
    expect(read.content).toBe('kept')
  })

  it('rejects symbolic-link cycles with PATH_CYCLE', async () => {
    symlinkSync('b', path.join(root, 'a'))
    symlinkSync('a', path.join(root, 'b'))
    await expectCode(() => port.readFile(root, 'a'), 'PATH_CYCLE')
    await expectCode(() => port.stat(root, 'a'), 'PATH_CYCLE')
    await expectCode(() => port.normalize(root, 'a'), 'PATH_CYCLE')
  })

  it('reports missing paths as NOT_FOUND', async () => {
    await expectCode(() => port.readFile(root, 'missing.txt'), 'NOT_FOUND')
    await expectCode(() => port.listDir(root, 'missing-dir'), 'NOT_FOUND')
    await expectCode(() => port.rename(root, 'missing.txt', 'target.txt'), 'NOT_FOUND')
    expect(await port.stat(root, 'missing.txt')).toBeNull()
  })
})

describe('read and write', () => {
  it('reads text with the maxBytes truncation marker', async () => {
    writeFileSync(path.join(root, 'file.txt'), 'x'.repeat(100))
    const full = await port.readFile(root, 'file.txt')
    expect(full).toEqual({ content: 'x'.repeat(100), binary: false, truncated: false, size: 100 })

    const capped = await port.readFile(root, 'file.txt', { maxBytes: 10 })
    expect(capped).toEqual({ content: 'x'.repeat(10), binary: false, truncated: true, size: 100 })

    expect(await port.readFile(root, 'file.txt', { maxBytes: 0 })).toEqual({
      content: '',
      binary: false,
      truncated: true,
      size: 100,
    })
  })

  it('detects binary files and returns an empty content', async () => {
    writeFileSync(path.join(root, 'bin.dat'), Buffer.from([0x41, 0x00, 0x42, 0x43]))
    const result = await port.readFile(root, 'bin.dat')
    expect(result.binary).toBe(true)
    expect(result.content).toBe('')
    expect(result.size).toBe(4)
    expect(result.truncated).toBe(false)
  })

  it('writes text creating parents and reports byte counts', async () => {
    const result = await port.writeFile(root, 'deep/nested/héllo.txt', 'héllo')
    expect(result.bytesWritten).toBe(Buffer.byteLength('héllo', 'utf8'))
    const read = await port.readFile(root, 'deep/nested/héllo.txt')
    expect(read.content).toBe('héllo')
    // Overwrites wholesale.
    await port.writeFile(root, 'deep/nested/héllo.txt', 'new')
    expect((await port.readFile(root, 'deep/nested/héllo.txt')).content).toBe('new')
  })

  it('refuses to read a directory', async () => {
    mkdirSync(path.join(root, 'folder'))
    await expectCode(() => port.readFile(root, 'folder'), 'NOT_FOUND')
  })

  it('readBytes returns raw bytes with the truncation marker', async () => {
    const raw = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    writeFileSync(path.join(root, 'img.bin'), raw)

    const full = await port.readBytes(root, 'img.bin')
    expect(Buffer.from(full.bytes)).toEqual(raw)
    expect(full.truncated).toBe(false)
    expect(full.size).toBe(raw.length)

    const capped = await port.readBytes(root, 'img.bin', { maxBytes: 2 })
    expect(Buffer.from(capped.bytes)).toEqual(raw.subarray(0, 2))
    expect(capped.truncated).toBe(true)
    expect(capped.size).toBe(raw.length)

    await expectCode(() => port.readBytes(root, 'missing.bin'), 'NOT_FOUND')
  })

  // excel S-02 R27〔2026-12-10〕: raw byte writes with the writeFile path
  // contract — containment, parent creation and byte-exact reads.
  it('writeBytes writes raw bytes creating parents and round-trips', async () => {
    const raw = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff])
    const written = await port.writeBytes(root, 'out/book.xlsx', raw)
    expect(written.bytesWritten).toBe(raw.length)

    const read = await port.readBytes(root, 'out/book.xlsx')
    expect(Buffer.from(read.bytes)).toEqual(raw)
    expect(read.size).toBe(raw.length)
    // Binary detection on the text read sees the NUL byte.
    expect((await port.readFile(root, 'out/book.xlsx')).binary).toBe(true)

    // Overwrites an existing file wholesale.
    const second = await port.writeBytes(root, 'out/book.xlsx', Buffer.from('text'))
    expect(second.bytesWritten).toBe(4)
    expect((await port.readFile(root, 'out/book.xlsx'))).toEqual({
      content: 'text',
      binary: false,
      truncated: false,
      size: 4,
    })
  })

  it('writeBytes follows the writeFile path contract on escapes', async () => {
    writeFileSync(path.join(path.dirname(root), 'outside.bin'), 'secret')
    await expectCode(() => port.writeBytes(root, '../outside.bin', Buffer.from('x')), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.writeBytes(root, '/etc/hosts', Buffer.from('x')), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.writeBytes(root, 'sub/../../escape.bin', Buffer.from('x')), 'PATH_OUTSIDE_ROOT')
  })

  // specs/excel R27〔2026-12-29 补 · 安全审查〕: a dangling link as the final
  // component must not let the kernel create the file at the link's outside
  // target — writes refuse any symlink final component with
  // PATH_OUTSIDE_ROOT, backed by an O_NOFOLLOW open.
  it('refuses a dangling link with an absolute outside target and creates nothing outside', async () => {
    const outside = path.join(path.dirname(root), 'dangling-abs.txt')
    symlinkSync(outside, path.join(root, 'dangling-abs'))
    await expectCode(() => port.writeFile(root, 'dangling-abs', 'x'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.writeBytes(root, 'dangling-abs', Buffer.from('x')), 'PATH_OUTSIDE_ROOT')
    expect(existsSync(outside)).toBe(false)
  })

  it('refuses dangling links with relative targets, nested ones included', async () => {
    symlinkSync('dangling-target.txt', path.join(root, 'dangling-rel'))
    mkdirSync(path.join(root, 'sub'))
    symlinkSync('dangling-target.txt', path.join(root, 'sub', 'dangling-nested'))
    await expectCode(() => port.writeFile(root, 'dangling-rel', 'x'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.writeBytes(root, 'sub/dangling-nested', Buffer.from('x')), 'PATH_OUTSIDE_ROOT')
    expect(existsSync(path.join(root, 'dangling-target.txt'))).toBe(false)
    expect(existsSync(path.join(root, 'sub', 'dangling-target.txt'))).toBe(false)
  })

  it('still writes fresh and regular files; in-root links that resolve stay writable', async () => {
    await port.writeFile(root, 'fresh.txt', 'fresh')
    symlinkSync('gone.txt', path.join(root, 'broken'))
    await expectCode(() => port.writeFile(root, 'broken', 'x'), 'PATH_OUTSIDE_ROOT')
    await port.writeFile(root, 'fresh.txt', 'rewritten')
    await port.writeBytes(root, 'fresh.txt', Buffer.from('again'))
    expect((await port.readFile(root, 'fresh.txt')).content).toBe('again')

    await port.writeFile(root, 'real.txt', 'kept')
    symlinkSync('real.txt', path.join(root, 'alias.txt'))
    await port.writeFile(root, 'alias.txt', 'via-link')
    expect((await port.readFile(root, 'real.txt')).content).toBe('via-link')
  })
})

describe('link (exclusive publish, specs/qrsync R7〔2026-12-29 补〕)', () => {
  it('publishes a hard link and keeps the source in place', async () => {
    await port.writeFile(root, 'source.txt', 'shared')
    await port.link(root, 'source.txt', 'published.txt')
    expect((await port.readFile(root, 'published.txt')).content).toBe('shared')
    expect((await port.readFile(root, 'source.txt')).content).toBe('shared')
  })

  it('refuses an existing target — file, directory or symlink — with ALREADY_EXISTS', async () => {
    await port.writeFile(root, 'source.txt', 'shared')
    await port.writeFile(root, 'taken.txt', 'kept')
    mkdirSync(path.join(root, 'folder'))
    symlinkSync('taken.txt', path.join(root, 'link-name'))
    await expectCode(() => port.link(root, 'source.txt', 'taken.txt'), 'ALREADY_EXISTS')
    await expectCode(() => port.link(root, 'source.txt', 'link-name'), 'ALREADY_EXISTS')
    expect((await port.readFile(root, 'taken.txt')).content).toBe('kept')
  })

  it('maps a missing endpoint to NOT_FOUND, a directory source to IS_DIRECTORY', async () => {
    await port.writeFile(root, 'a.txt', 'a')
    mkdirSync(path.join(root, 'folder'))
    await expectCode(() => port.link(root, 'missing.txt', 'never.txt'), 'NOT_FOUND')
    await expectCode(() => port.link(root, 'folder', 'never-dir-link'), 'IS_DIRECTORY')
  })

  it('follows the common path contract on escapes', async () => {
    writeFileSync(path.join(path.dirname(root), 'outside.txt'), 'secret')
    await expectCode(() => port.link(root, '../outside.txt', 'x.txt'), 'PATH_OUTSIDE_ROOT')
    await expectCode(() => port.link(root, 'a.txt', '../outside.txt'), 'PATH_OUTSIDE_ROOT')
  })
})

describe('listDir, stat, normalize', () => {
  it('lists children sorted by name with kinds and file sizes', async () => {
    mkdirSync(path.join(root, 'z-folder'))
    writeFileSync(path.join(root, 'a-file.txt'), 'abcdef')
    symlinkSync('a-file.txt', path.join(root, 'm-link'))

    const entries = await port.listDir(root, '.')
    expect(entries).toEqual([
      { name: 'a-file.txt', kind: 'file', size: 6 },
      { name: 'm-link', kind: 'symlink' },
      { name: 'z-folder', kind: 'directory' },
    ])
  })

  it('stats following symlinks and resolves null when missing', async () => {
    mkdirSync(path.join(root, 'folder'))
    writeFileSync(path.join(root, 'file.txt'), 'abcdef')
    symlinkSync('file.txt', path.join(root, 'link.txt'))

    expect(await port.stat(root, 'file.txt')).toEqual({ kind: 'file', size: 6, mtimeMs: expect.any(Number) })
    expect(await port.stat(root, 'folder')).toEqual({ kind: 'directory', size: 0, mtimeMs: expect.any(Number) })
    expect(await port.stat(root, 'link.txt')).toEqual({ kind: 'file', size: 6, mtimeMs: expect.any(Number) })
  })

  it('normalizes paths resolving dots, symlinks and missing segments', async () => {
    mkdirSync(path.join(root, 'sub'))
    writeFileSync(path.join(root, 'sub', 'x.txt'), 'x')
    symlinkSync('sub', path.join(root, 'alias'))

    expect(await port.normalize(root, '.')).toBe('.')
    expect(await port.normalize(root, 'alias/x.txt')).toBe('sub/x.txt')
    expect(await port.normalize(root, 'sub/../sub/x.txt')).toBe('sub/x.txt')
    expect(await port.normalize(root, 'newdir/newfile.txt')).toBe('newdir/newfile.txt')
  })
})

describe('rename', () => {
  it('moves within the root, replacing the target wholesale', async () => {
    await port.writeFile(root, 'a.txt', 'A')
    await port.writeFile(root, 'c.txt', 'C')

    await port.rename(root, 'a.txt', 'b.txt')
    expect((await port.readFile(root, 'b.txt')).content).toBe('A')
    await expectCode(() => port.readFile(root, 'a.txt'), 'NOT_FOUND')

    await port.rename(root, 'b.txt', 'c.txt')
    expect((await port.readFile(root, 'c.txt')).content).toBe('A')
  })

  it('normalizes before moving so symlinked parents stay inside', async () => {
    mkdirSync(path.join(root, 'sub'))
    await port.writeFile(root, 'sub/one.txt', 'one')
    symlinkSync('sub', path.join(root, 'alias'))

    await port.rename(root, 'alias/one.txt', 'sub/two.txt')
    expect((await port.readFile(root, 'sub/two.txt')).content).toBe('one')
  })
})

describe('remove', () => {
  it('deletes files and whole directory trees, rejecting missing paths and the root', async () => {
    writeFileSync(path.join(root, 'a.txt'), 'A')
    mkdirSync(path.join(root, 'nested'))
    writeFileSync(path.join(root, 'nested', 'b.txt'), 'B')

    await port.remove(root, 'a.txt')
    await expect(port.stat(root, 'a.txt')).resolves.toBeNull()

    await port.remove(root, 'nested')
    await expect(port.stat(root, 'nested/b.txt')).resolves.toBeNull()

    await expect(port.remove(root, 'ghost.txt')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(port.remove(root, '.')).rejects.toMatchObject({ code: 'IS_DIRECTORY' })
  })

  it('rejects out-of-root targets', async () => {
    await expect(port.remove(root, '../outside.txt')).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
  })
})
