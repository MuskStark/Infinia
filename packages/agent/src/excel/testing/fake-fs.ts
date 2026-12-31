/// <reference types="node" />

import type {
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsPort,
  FsReadOptions,
  FsWriteResult,
} from '@infinia/v2-protocol'

/**
 * Bytes-backed in-memory `FsPort` for the excel tests. The shared text-only
 * fake cannot carry zip bytes losslessly (UTF-8 round-trips corrupt binary),
 * so this one stores real `Uint8Array` content (card R6.2a, tests note). It
 * also supports a `stat` size override (E13's oversized file) and records
 * every method call so tests can assert the engine never writes (E10).
 */

/** Port-style failure with a machine-readable code (mirrors PortError). */
class FakeBytesFsError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'FakeBytesFsError'
    this.code = code
  }
}

const SEPARATOR = '\u0000'

function splitPath(path: string): string[] {
  return path.split('/')
}

function joinPath(segments: string[]): string {
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length === 0) throw new FakeBytesFsError('PATH_OUTSIDE_ROOT', 'path escapes the root')
      out.pop()
      continue
    }
    out.push(segment)
  }
  return out.length === 0 ? '.' : out.join('/')
}

export class FakeBytesFs implements FsPort {
  /** Every method name invoked, in order (E10 write assertions). */
  readonly calls: string[] = []
  /** Every `writeBytes` call with its path and payload (E12 undo assertions). */
  readonly writtenBytes: { root: string; path: string; bytes: Uint8Array }[] = []

  private readonly files = new Map<string, Uint8Array>()
  private readonly dirs = new Set<string>()
  private readonly statSizes = new Map<string, number>()

  private key(root: string, rel: string): string {
    return `${root}${SEPARATOR}${rel}`
  }

  /** Store real bytes and imply the ancestor directories. */
  seedBytes(root: string, path: string, bytes: Uint8Array): void {
    const rel = joinPath(splitPath(path))
    this.files.set(this.key(root, rel), bytes)
    this.seedAncestors(root, rel)
  }

  /** Seed an empty directory. */
  seedDir(root: string, path: string): void {
    const rel = joinPath(splitPath(path))
    if (rel !== '.') this.dirs.add(this.key(root, rel))
    this.seedAncestors(root, rel)
  }

  /** Force what `stat` reports for a path without storing the bytes (E13). */
  seedStatSize(root: string, path: string, size: number): void {
    const rel = joinPath(splitPath(path))
    this.statSizes.set(this.key(root, rel), size)
    this.seedAncestors(root, rel)
  }

  private resolve(root: string, path: string): string {
    return joinPath(splitPath(path))
  }

  private seedAncestors(root: string, rel: string): void {
    const segments = rel.split('/')
    for (let count = 1; count < segments.length; count += 1) {
      this.dirs.add(this.key(root, segments.slice(0, count).join('/')))
    }
  }

  async readBytes(root: string, path: string, options?: FsReadOptions): Promise<FileBytesReadResult> {
    this.calls.push('readBytes')
    const rel = this.resolve(root, path)
    const bytes = this.files.get(this.key(root, rel))
    if (bytes === undefined) throw new FakeBytesFsError('NOT_FOUND', `'${path}' does not exist`)
    const maxBytes = options?.maxBytes
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      return { bytes: bytes.slice(0, maxBytes), truncated: true, size: bytes.byteLength }
    }
    return { bytes, truncated: false, size: bytes.byteLength }
  }

  async readFile(): Promise<FileReadResult> {
    throw new Error('not implemented: readFile')
  }

  async writeFile(): Promise<FsWriteResult> {
    this.calls.push('writeFile')
    throw new Error('not implemented: writeFile')
  }

  async writeBytes(root: string, path: string, bytes: Uint8Array): Promise<FsWriteResult> {
    this.calls.push('writeBytes')
    const rel = this.resolve(root, path)
    this.files.set(this.key(root, rel), bytes)
    this.seedAncestors(root, rel)
    this.writtenBytes.push({ root, path: rel, bytes })
    return { bytesWritten: bytes.byteLength }
  }

  async listDir(root: string, path: string): Promise<FsEntry[]> {
    this.calls.push('listDir')
    const rel = this.resolve(root, path)
    const prefix = rel === '.' ? '' : `${rel}/`
    const rootPrefix = `${root}${SEPARATOR}`
    const children = new Map<string, FsEntry>()
    const relOf = (key: string): string | null =>
      key.startsWith(rootPrefix) ? key.slice(rootPrefix.length) : null
    for (const [key, bytes] of this.files) {
      const owned = relOf(key)
      if (owned === null || !owned.startsWith(prefix)) continue
      const name = owned.slice(prefix.length)
      if (name === '' || name.includes('/')) continue
      children.set(name, { name, kind: 'file', size: bytes.byteLength })
    }
    for (const key of this.dirs) {
      const owned = relOf(key)
      if (owned === null || !owned.startsWith(prefix)) continue
      const name = owned.slice(prefix.length)
      if (name === '' || name.includes('/')) continue
      if (!children.has(name)) children.set(name, { name, kind: 'directory' })
    }
    return [...children.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  async stat(root: string, path: string): Promise<FileStat | null> {
    this.calls.push('stat')
    const rel = this.resolve(root, path)
    const key = this.key(root, rel)
    const override = this.statSizes.get(key)
    if (override !== undefined) return { kind: 'file', size: override }
    const bytes = this.files.get(key)
    if (bytes !== undefined) return { kind: 'file', size: bytes.byteLength }
    if (rel === '.' || this.dirs.has(key)) return { kind: 'directory', size: 0 }
    return null
  }

  async normalize(root: string, path: string): Promise<string> {
    this.calls.push('normalize')
    return this.resolve(root, path)
  }

  async rename(): Promise<void> {
    throw new Error('not implemented: rename')
  }

  async link(root: string, from: string, to: string): Promise<void> {
    this.calls.push('link')
    const source = this.resolve(root, from)
    const bytes = this.files.get(this.key(root, source))
    if (bytes === undefined) throw new FakeBytesFsError('NOT_FOUND', `'${from}' does not exist`)
    const target = this.resolve(root, to)
    const key = this.key(root, target)
    if (this.files.has(key) || this.dirs.has(key)) {
      throw new FakeBytesFsError('ALREADY_EXISTS', `'${to}' already exists`)
    }
    this.files.set(key, bytes)
    this.seedAncestors(root, target)
  }

  async remove(root: string, path: string): Promise<void> {
    this.calls.push('remove')
    const rel = this.resolve(root, path)
    const key = this.key(root, rel)
    if (this.files.has(key)) {
      this.files.delete(key)
      return
    }
    if (this.dirs.has(key)) {
      const prefix = `${key}/`
      for (const fileKey of [...this.files.keys()]) {
        if (fileKey.startsWith(prefix)) this.files.delete(fileKey)
      }
      for (const dirKey of [...this.dirs.keys()]) {
        if (dirKey.startsWith(prefix)) this.dirs.delete(dirKey)
      }
      this.dirs.delete(key)
      return
    }
    throw new FakeBytesFsError('NOT_FOUND', `'${path}' does not exist`)
  }
}
