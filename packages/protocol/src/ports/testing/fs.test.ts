import { describe, expect, it } from 'vitest'

import { PortError } from './port-error.js'
import { FakeFsPort, FakeSnapshotStore } from './fs.js'

const ROOT = '/workspace'

describe('FakeFsPort', () => {
  it('rejects out-of-root paths, including through symlinks', async () => {
    const fs = new FakeFsPort()
    fs.seedSymlink(ROOT, 'link', '../outside')

    await expect(fs.normalize(ROOT, '../secret')).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
    await expect(fs.writeFile(ROOT, 'a/../../escape.txt', 'x')).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
    await expect(fs.normalize(ROOT, 'link/file.txt')).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
    try {
      await fs.normalize(ROOT, '../x')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(PortError)
    }
  })

  it('normalizes . and .. within the root', async () => {
    const fs = new FakeFsPort()
    await expect(fs.normalize(ROOT, 'a/./b/../c.txt')).resolves.toBe('a/c.txt')
    await expect(fs.normalize(ROOT, '.')).resolves.toBe('.')
  })

  it('rejects symlink cycles', async () => {
    const fs = new FakeFsPort()
    fs.seedSymlink(ROOT, 'a', 'b')
    fs.seedSymlink(ROOT, 'b', 'a')
    await expect(fs.normalize(ROOT, 'a/file')).rejects.toMatchObject({ code: 'PATH_CYCLE' })
  })

  it('flags truncation and binary content on read', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'notes/app.txt', 'hello world')
    fs.seedFile(ROOT, 'notes/img.png', 'raw-bytes', { binary: true })

    const truncated = await fs.readFile(ROOT, 'notes/app.txt', { maxBytes: 5 })
    expect(truncated).toEqual({
      content: 'hello',
      binary: false,
      truncated: true,
      size: 11,
    })

    const binary = await fs.readFile(ROOT, 'notes/img.png')
    expect(binary).toEqual({ content: '', binary: true, truncated: false, size: 9 })

    await expect(fs.readFile(ROOT, 'notes/missing.txt')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })

  it('readBytes returns raw bytes with the truncation marker', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'img.png', 'raw-bytes', { binary: true })

    const full = await fs.readBytes(ROOT, 'img.png')
    expect(new TextDecoder().decode(full.bytes)).toBe('raw-bytes')
    expect(full).toMatchObject({ truncated: false, size: 9 })

    const truncated = await fs.readBytes(ROOT, 'img.png', { maxBytes: 3 })
    expect(new TextDecoder().decode(truncated.bytes)).toBe('raw')
    expect(truncated).toMatchObject({ truncated: true, size: 9 })

    await expect(fs.readBytes(ROOT, 'missing.png')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('round-trips writes and reflects them in listDir and stat', async () => {
    const fs = new FakeFsPort()
    const written = await fs.writeFile(ROOT, 'src/deep/mod.ts', 'export {}')
    expect(written.bytesWritten).toBe(9)

    const stat = await fs.stat(ROOT, 'src/deep/mod.ts')
    expect(stat).toEqual({ kind: 'file', size: 9, mtimeMs: expect.any(Number) })
    await expect(fs.stat(ROOT, 'missing')).resolves.toBeNull()

    fs.seedDir(ROOT, 'docs')
    fs.seedSymlink(ROOT, 'docs/latest', '../src/deep/mod.ts')
    const entries = await fs.listDir(ROOT, '.')
    expect(entries.map((entry) => [entry.name, entry.kind])).toEqual([
      ['docs', 'directory'],
      ['src', 'directory'],
    ])

    const docs = await fs.listDir(ROOT, 'docs')
    expect(docs.map((entry) => entry.name)).toEqual(['latest'])
    expect(docs[0]?.kind).toBe('symlink')
  })

  it('renames within the root, replacing the target, and rejects escapes', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'tmp/rules.json', '{"version":1}')
    fs.seedFile(ROOT, 'rules.json', 'stale')

    // Atomic replace: the temp file moves over the existing target wholesale.
    await fs.rename(ROOT, 'tmp/rules.json', 'rules.json')
    await expect(fs.readFile(ROOT, 'rules.json')).resolves.toMatchObject({
      content: '{"version":1}',
    })
    await expect(fs.stat(ROOT, 'tmp/rules.json')).resolves.toBeNull()

    // Directories move with their descendants.
    fs.seedFile(ROOT, 'a/b.txt', 'B')
    await fs.rename(ROOT, 'a', 'c')
    await expect(fs.readFile(ROOT, 'c/b.txt')).resolves.toMatchObject({ content: 'B' })
    await expect(fs.stat(ROOT, 'a')).resolves.toBeNull()

    // Path contract: out-of-root `to` and missing `from` are rejected.
    await expect(fs.rename(ROOT, 'rules.json', '../outside.json')).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
    await expect(fs.rename(ROOT, 'missing.txt', 'x.txt')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  })
})

// excel S-02 R27〔2026-12-10〕: `writeBytes` — raw byte writes with the
// `writeFile` path contract; the fake keeps the exact bytes for `readBytes`
// and derives `readFile`'s binary flag from NUL presence.
describe('FakeFsPort.writeBytes', () => {
  it('round-trips bytes through readBytes exactly', async () => {
    const fs = new FakeFsPort()
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff])
    const written = await fs.writeBytes(ROOT, 'out/orders.xlsx', bytes)
    expect(written.bytesWritten).toBe(6)

    const read = await fs.readBytes(ROOT, 'out/orders.xlsx')
    expect(Array.from(read.bytes)).toEqual([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff])
    expect(read.truncated).toBe(false)
    expect(read.size).toBe(6)

    const truncated = await fs.readBytes(ROOT, 'out/orders.xlsx', { maxBytes: 2 })
    expect(Array.from(truncated.bytes)).toEqual([0x50, 0x4b])
    expect(truncated.truncated).toBe(true)
    expect(truncated.size).toBe(6)
  })

  it('reports binary on NUL and the UTF-8 text otherwise', async () => {
    const fs = new FakeFsPort()
    await fs.writeBytes(ROOT, 'bin.dat', new Uint8Array([104, 105, 0, 33]))
    await expect(fs.readFile(ROOT, 'bin.dat')).resolves.toEqual({
      content: '',
      binary: true,
      truncated: false,
      size: 4,
    })

    await fs.writeBytes(ROOT, 'text.txt', new TextEncoder().encode('héllo'))
    await expect(fs.readFile(ROOT, 'text.txt')).resolves.toEqual({
      content: 'héllo',
      binary: false,
      truncated: false,
      size: 6,
    })
    const stat = await fs.stat(ROOT, 'text.txt')
    expect(stat).toEqual({ kind: 'file', size: 6, mtimeMs: expect.any(Number) })
  })

  it('creates missing parent directories and honors the path contract', async () => {
    const fs = new FakeFsPort()
    await fs.writeBytes(ROOT, 'deep/nested/file.bin', new Uint8Array([1, 2, 3]))
    await expect(fs.listDir(ROOT, 'deep/nested')).resolves.toEqual([
      { name: 'file.bin', kind: 'file', size: 3 },
    ])

    await expect(fs.writeBytes(ROOT, '../escape.bin', new Uint8Array([1]))).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_ROOT',
    })
    await expect(fs.writeBytes(ROOT, '.', new Uint8Array([1]))).rejects.toMatchObject({
      code: 'IS_DIRECTORY',
    })
  })

  it('replaces an existing file and stores a copy of the caller buffer', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'doc.txt', 'old')
    const bytes = new TextEncoder().encode('new')
    await fs.writeBytes(ROOT, 'doc.txt', bytes)
    bytes.fill(0)
    await expect(fs.readBytes(ROOT, 'doc.txt')).resolves.toMatchObject({
      truncated: false,
      size: 3,
    })
    const read = await fs.readBytes(ROOT, 'doc.txt')
    expect(Array.from(read.bytes)).toEqual([110, 101, 119])
  })
})

describe('FakeFsPort.remove', () => {
  it('removes files, directory trees, and rejects missing paths and the root', async () => {
    const fs = new FakeFsPort()
    fs.seedFile(ROOT, 'a.txt', 'A')
    fs.seedFile(ROOT, 'dir/nested/b.txt', 'B')
    fs.seedDir(ROOT, 'dir/empty')

    await fs.remove(ROOT, 'a.txt')
    await expect(fs.stat(ROOT, 'a.txt')).resolves.toBeNull()

    await fs.remove(ROOT, 'dir')
    await expect(fs.stat(ROOT, 'dir/nested/b.txt')).resolves.toBeNull()
    await expect(fs.stat(ROOT, 'dir')).resolves.toBeNull()

    await expect(fs.remove(ROOT, 'ghost.txt')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(fs.remove(ROOT, '.')).rejects.toMatchObject({ code: 'IS_DIRECTORY' })
    await expect(fs.remove(ROOT, '../outside')).rejects.toMatchObject({ code: 'PATH_OUTSIDE_ROOT' })
  })
})

describe('FakeSnapshotStore', () => {
  const decoder = new TextDecoder()

  function text(bytes: Uint8Array | null): string {
    return bytes === null ? '<null>' : decoder.decode(bytes)
  }

  it('keeps the earliest copy per path in save order and loads it back', async () => {
    const store = new FakeSnapshotStore()
    await store.save('s_1', 'call_1', 'a.txt', new TextEncoder().encode('earliest'))
    await store.save('s_1', 'call_2', 'a.txt', new TextEncoder().encode('later'))
    await store.save('s_1', 'call_2', 'b.txt', new TextEncoder().encode('bee'))

    expect(text(await store.load('s_1', 'a.txt'))).toBe('earliest')
    expect(text(await store.load('s_1', 'missing.txt'))).toBe('<null>')

    const records = await store.list('s_1')
    expect(records.map((record) => record.path)).toEqual(['a.txt', 'b.txt'])
    expect(records.map((record) => record.callId)).toEqual(['call_1', 'call_2'])
    // Strictly increasing savedAt makes "earliest" deterministic.
    const [first, second] = records
    expect(first !== undefined && second !== undefined && first.savedAt < second.savedAt).toBe(true)
  })

  it('clears the whole session or one path, per the R35 scoping', async () => {
    const store = new FakeSnapshotStore()
    await store.save('s_1', 'call_1', 'a.txt', new TextEncoder().encode('a'))
    await store.save('s_1', 'call_1', 'b.txt', new TextEncoder().encode('b'))

    await store.clear('s_1', 'a.txt')
    expect(text(await store.load('s_1', 'a.txt'))).toBe('<null>')
    expect(text(await store.load('s_1', 'b.txt'))).toBe('b')

    await store.clear('s_1')
    await expect(store.list('s_1')).resolves.toEqual([])
  })

  it('keeps sessions isolated', async () => {
    const store = new FakeSnapshotStore()
    await store.save('s_1', 'call_1', 'a.txt', new TextEncoder().encode('one'))
    await store.save('s_2', 'call_1', 'a.txt', new TextEncoder().encode('two'))
    expect(text(await store.load('s_1', 'a.txt'))).toBe('one')
    expect(text(await store.load('s_2', 'a.txt'))).toBe('two')
    await store.clear('s_1')
    expect(text(await store.load('s_2', 'a.txt'))).toBe('two')
  })
})
