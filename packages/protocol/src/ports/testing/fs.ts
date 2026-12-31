/// <reference types="node" />

import type {
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsNodeKind,
  FsPort,
  FsReadOptions,
  FsWriteResult,
  SnapshotRecord,
  SnapshotStore,
} from '../fs.js'
import { PortError } from './port-error.js'

const MAX_SYMLINK_HOPS = 40
const SEPARATOR = '\u0000'

interface FileEntry {
  content: string
  binary: boolean
  mtimeMs: number
  /** Exact bytes behind the entry; set by `writeBytes` (excel S-02 R27). */
  bytes?: Uint8Array
}

function splitPath(path: string): string[] {
  if (path.includes('\0')) throw new PortError('PATH_INVALID', 'path contains a NUL byte')
  return path.split('/')
}

function joinPath(segments: string[]): string {
  return segments.length === 0 ? '.' : segments.join('/')
}

const encoder = new TextEncoder()

/** Exact bytes of an entry: the stored byte write, or the encoded text. */
function bytesOf(file: FileEntry): Uint8Array {
  return file.bytes ?? encoder.encode(file.content)
}

/**
 * In-memory `FsPort`. State is per `root`: files (text or marked binary),
 * directories (implied by writes) and programmatic symbolic links
 * (`seedSymlink`). Path resolution matches the port contract: `.` and `..`
 * collapse, stored symlinks are expanded (with a hop limit), and any
 * resolution that escapes `root` throws `PATH_OUTSIDE_ROOT`. `rename` moves
 * files, symlinks or whole directories within the root and replaces an
 * existing target wholesale (rename(2) semantics); `link` publishes a file
 * under a new name exclusively (link(2) semantics, `ALREADY_EXISTS` when the
 * name exists). Files carry an `mtimeMs`
 * that advances on every seed or write, so the workspace snapshot comparison
 * (S-15 R32〔2026-12-03 补〕) can tell rewrites apart in tests.
 */
export class FakeFsPort implements FsPort {
  private readonly files = new Map<string, FileEntry>()
  private readonly dirs = new Set<string>()
  private readonly symlinks = new Map<string, string>()
  private mtimeCounter = 0

  private key(root: string, rel: string): string {
    return `${root}${SEPARATOR}${rel}`
  }

  /** Deterministic, strictly increasing fake modification time. */
  private nextMtimeMs(): number {
    this.mtimeCounter += 1
    return Date.UTC(2026, 0, 1) + this.mtimeCounter
  }

  // --- test seeding ---------------------------------------------------------

  /** Seed a file without going through the port (binary flag optional). */
  seedFile(root: string, path: string, content: string, options?: { binary?: boolean }): void {
    const rel = this.collapse(splitPath(path), path)
    this.files.set(this.key(root, rel), {
      content,
      binary: options?.binary ?? false,
      mtimeMs: this.nextMtimeMs(),
    })
    this.seedAncestors(root, rel)
  }

  /** Seed an empty directory. */
  seedDir(root: string, path: string): void {
    const rel = this.collapse(splitPath(path), path)
    if (rel !== '.') this.dirs.add(this.key(root, rel))
    this.seedAncestors(root, rel)
  }

  /** Seed a symbolic link; `target` is relative to the link's directory, or root-absolute. */
  seedSymlink(root: string, path: string, target: string): void {
    const rel = this.collapse(splitPath(path), path)
    this.symlinks.set(this.key(root, rel), target)
    this.seedAncestors(root, rel)
  }

  // --- FsPort ---------------------------------------------------------------

  async readFile(root: string, path: string, options?: FsReadOptions): Promise<FileReadResult> {
    const rel = this.resolve(root, path)
    const file = this.files.get(this.key(root, rel))
    if (file === undefined) {
      if (this.dirs.has(this.key(root, rel))) {
        throw new PortError('IS_DIRECTORY', `'${path}' is a directory`)
      }
      throw new PortError('NOT_FOUND', `'${path}' does not exist in root '${root}'`)
    }
    const size = bytesOf(file).byteLength
    if (file.binary) return { content: '', binary: true, truncated: false, size }
    const maxBytes = options?.maxBytes
    if (maxBytes !== undefined && size > maxBytes) {
      const bytes = bytesOf(file)
      return {
        content: new TextDecoder().decode(bytes.slice(0, maxBytes)),
        binary: false,
        truncated: true,
        size,
      }
    }
    return { content: file.content, binary: false, truncated: false, size }
  }

  async readBytes(root: string, path: string, options?: FsReadOptions): Promise<FileBytesReadResult> {
    const rel = this.resolve(root, path)
    const file = this.files.get(this.key(root, rel))
    if (file === undefined) {
      if (this.dirs.has(this.key(root, rel))) {
        throw new PortError('IS_DIRECTORY', `'${path}' is a directory`)
      }
      throw new PortError('NOT_FOUND', `'${path}' does not exist in root '${root}'`)
    }
    const bytes = bytesOf(file)
    const maxBytes = options?.maxBytes
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      return { bytes: bytes.slice(0, maxBytes), truncated: true, size: bytes.byteLength }
    }
    return { bytes, truncated: false, size: bytes.byteLength }
  }

  async writeFile(root: string, path: string, content: string): Promise<FsWriteResult> {
    const rel = this.resolve(root, path)
    if (rel === '.') throw new PortError('IS_DIRECTORY', "cannot write the root itself")
    this.files.set(this.key(root, rel), { content, binary: false, mtimeMs: this.nextMtimeMs() })
    this.seedAncestors(root, rel)
    return { bytesWritten: encoder.encode(content).byteLength }
  }

  async writeBytes(root: string, path: string, bytes: Uint8Array): Promise<FsWriteResult> {
    const rel = this.resolve(root, path)
    if (rel === '.') throw new PortError('IS_DIRECTORY', "cannot write the root itself")
    // Snapshot the caller's buffer so later mutation stays invisible (the
    // entry keeps the exact bytes for `readBytes`).
    const stored = new Uint8Array(bytes)
    this.files.set(this.key(root, rel), {
      // `readFile` reports binary when the bytes contain NUL, else the text.
      content: new TextDecoder().decode(stored),
      binary: stored.includes(0),
      mtimeMs: this.nextMtimeMs(),
      bytes: stored,
    })
    this.seedAncestors(root, rel)
    return { bytesWritten: stored.byteLength }
  }

  async listDir(root: string, path: string): Promise<FsEntry[]> {
    const rel = this.resolve(root, path)
    const dirPrefix = rel === '.' ? '' : `${rel}/`
    const rootPrefix = `${root}${SEPARATOR}`
    const children = new Map<string, FsEntry>()
    const collect = (fullRel: string, kind: FsNodeKind, size?: number): void => {
      if (!fullRel.startsWith(dirPrefix)) return
      const remainder = fullRel.slice(dirPrefix.length)
      if (remainder === '' || remainder.includes('/') || remainder.includes('\0')) return
      const childKey = this.key(root, `${dirPrefix}${remainder}`)
      const entry: FsEntry = {
        name: remainder,
        kind: this.symlinks.has(childKey) ? 'symlink' : kind,
      }
      if (size !== undefined && entry.kind === 'file') entry.size = size
      children.set(remainder, entry)
    }
    // Only keys stored under THIS root may contribute (a fixed-offset slice
    // would otherwise pull in entries of same-length other roots).
    const relOf = (key: string): string | null =>
      key.startsWith(rootPrefix) ? key.slice(rootPrefix.length) : null
    for (const [key, file] of this.files) {
      const owned = relOf(key)
      if (owned !== null) collect(owned, 'file', bytesOf(file).byteLength)
    }
    for (const key of this.dirs) {
      const owned = relOf(key)
      if (owned !== null) collect(owned, 'directory')
    }
    for (const key of this.symlinks.keys()) {
      const owned = relOf(key)
      if (owned !== null) collect(owned, 'symlink')
    }
    return [...children.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  async stat(root: string, path: string): Promise<FileStat | null> {
    const rel = this.resolve(root, path)
    const file = this.files.get(this.key(root, rel))
    if (file !== undefined) {
      return { kind: 'file', size: bytesOf(file).byteLength, mtimeMs: file.mtimeMs }
    }
    if (rel === '.' || this.dirs.has(this.key(root, rel))) {
      return { kind: 'directory', size: 0 }
    }
    return null
  }

  async normalize(root: string, path: string): Promise<string> {
    return this.resolve(root, path)
  }

  async rename(root: string, from: string, to: string): Promise<void> {
    const src = this.resolve(root, from)
    const dst = this.resolve(root, to)
    if (src === '.' || dst === '.') {
      throw new PortError('IS_DIRECTORY', 'cannot rename to or from the root itself')
    }
    const sourceKey = this.key(root, src)
    const exists =
      this.files.has(sourceKey) || this.dirs.has(sourceKey) || this.symlinks.has(sourceKey)
    if (!exists) {
      throw new PortError('NOT_FOUND', `'${from}' does not exist in root '${root}'`)
    }
    // Move the node itself plus, for directories, every descendant. Both
    // resolutions already threw on any out-of-root path, so `dst` stays in
    // bounds and the move replaces an existing `to` wholesale (rename(2)).
    const moves: Array<[string, string]> = [[src, dst]]
    const srcPrefix = `${src}/`
    const strip = root.length + SEPARATOR.length
    for (const map of [this.files, this.dirs, this.symlinks]) {
      for (const key of map.keys()) {
        const rel = key.slice(strip)
        if (rel.startsWith(srcPrefix)) moves.push([rel, `${dst}/${rel.slice(srcPrefix.length)}`])
      }
    }
    for (const [s, d] of moves) {
      const from = this.key(root, s)
      const to = this.key(root, d)
      const file = this.files.get(from)
      if (file !== undefined) {
        this.files.set(to, file)
        this.files.delete(from)
      }
      if (this.dirs.has(from)) {
        this.dirs.add(to)
        this.dirs.delete(from)
      }
      const target = this.symlinks.get(from)
      if (target !== undefined) {
        this.symlinks.set(to, target)
        this.symlinks.delete(from)
      }
    }
  }

  async link(root: string, from: string, to: string): Promise<void> {
    const src = this.resolve(root, from)
    const dst = this.resolve(root, to)
    if (src === '.' || dst === '.') {
      throw new PortError('IS_DIRECTORY', 'cannot link to or from the root itself')
    }
    const sourceKey = this.key(root, src)
    const file = this.files.get(sourceKey)
    if (file === undefined) {
      if (this.dirs.has(sourceKey) || this.symlinks.has(sourceKey)) {
        throw new PortError('IS_DIRECTORY', `'${from}' is not a regular file`)
      }
      throw new PortError('NOT_FOUND', `'${from}' does not exist in root '${root}'`)
    }
    const targetKey = this.key(root, dst)
    if (this.files.has(targetKey) || this.dirs.has(targetKey) || this.symlinks.has(targetKey)) {
      // Exclusive create: link(2) never replaces an existing name (specs/qrsync R7).
      throw new PortError('ALREADY_EXISTS', `'${to}' already exists in root '${root}'`)
    }
    // The copy shares the entry object, exactly as a hard link shares the
    // inode; the source name stays in place until removed.
    this.files.set(targetKey, file)
  }

  async remove(root: string, path: string): Promise<void> {
    const rel = this.resolve(root, path)
    if (rel === '.') throw new PortError('IS_DIRECTORY', 'cannot remove the root itself')
    const target = this.key(root, rel)
    const prefix = `${target}/`
    const exists =
      this.files.has(target) || this.dirs.has(target) || this.symlinks.has(target)
    if (!exists) throw new PortError('NOT_FOUND', `'${path}' does not exist in root '${root}'`)
    // Drop the node itself plus, for directories, every descendant key.
    for (const map of [this.files, this.dirs, this.symlinks]) {
      for (const key of [...map.keys()]) {
        if (key === target || key.startsWith(prefix)) map.delete(key)
      }
    }
  }

  // --- path resolution ------------------------------------------------------

  /** Collapse `.` and `..` only; throws when `..` escapes the root. */
  private collapse(queue: string[], original: string): string {
    const out: string[] = []
    for (const segment of queue) {
      if (segment === '' || segment === '.') continue
      if (segment === '..') {
        if (out.length === 0) throw new PortError('PATH_OUTSIDE_ROOT', `'${original}' escapes the root`)
        out.pop()
        continue
      }
      out.push(segment)
    }
    return joinPath(out)
  }

  /** Full resolution: collapse plus stored-symlink expansion with a hop limit. */
  private resolve(root: string, path: string): string {
    let queue = splitPath(path)
    const out: string[] = []
    let hops = 0
    let index = 0
    while (index < queue.length) {
      const segment = queue[index]
      index += 1
      if (segment === undefined || segment === '' || segment === '.') continue
      if (segment === '..') {
        if (out.length === 0) {
          throw new PortError('PATH_OUTSIDE_ROOT', `'${path}' escapes root '${root}'`)
        }
        out.pop()
        continue
      }
      out.push(segment)
      const target = this.symlinks.get(this.key(root, joinPath(out)))
      if (target !== undefined) {
        hops += 1
        if (hops > MAX_SYMLINK_HOPS) {
          throw new PortError('PATH_CYCLE', `'${path}' exceeds ${MAX_SYMLINK_HOPS} symlink hops`)
        }
        out.pop()
        const rest = queue.slice(index)
        if (target.startsWith('/')) out.length = 0
        queue = [...splitPath(target), ...rest]
        index = 0
      }
    }
    return joinPath(out)
  }

  private seedAncestors(root: string, rel: string): void {
    if (rel === '.') return
    const segments = rel.split('/')
    for (let count = 1; count < segments.length; count += 1) {
      const slice = segments.slice(0, count)
      const joined = joinPath(slice)
      if (joined !== '.') this.dirs.add(this.key(root, joined))
    }
  }
}

interface FakeSnapshotEntry {
  record: SnapshotRecord
  bytes: Uint8Array
}

/**
 * In-memory `SnapshotStore` (S-15 R32–R35). Entries keep insertion order per
 * session; `savedAt` comes from a monotonic counter so "earliest baseline" is
 * deterministic in tests. `load` returns the earliest copy for a path,
 * `clear` drops the whole session or only one path's baselines.
 */
export class FakeSnapshotStore implements SnapshotStore {
  private readonly sessions = new Map<string, FakeSnapshotEntry[]>()
  private counter = 0

  async save(sessionId: string, callId: string, relativePath: string, bytes: Uint8Array): Promise<void> {
    const entries = this.sessions.get(sessionId) ?? []
    if (!entries.some((entry) => entry.record.path === relativePath)) {
      this.counter += 1
      entries.push({
        record: {
          callId,
          path: relativePath,
          sizeBytes: bytes.byteLength,
          savedAt: new Date(Date.UTC(2026, 0, 1) + this.counter).toISOString(),
        },
        bytes,
      })
    }
    this.sessions.set(sessionId, entries)
  }

  async load(sessionId: string, relativePath: string): Promise<Uint8Array | null> {
    const entry = this.sessions.get(sessionId)?.find((item) => item.record.path === relativePath)
    return entry === undefined ? null : entry.bytes
  }

  async list(sessionId: string): Promise<SnapshotRecord[]> {
    return (this.sessions.get(sessionId) ?? []).map((entry) => ({ ...entry.record }))
  }

  async clear(sessionId: string, relativePath?: string): Promise<void> {
    if (relativePath === undefined) {
      this.sessions.delete(sessionId)
      return
    }
    const entries = (this.sessions.get(sessionId) ?? []).filter(
      (entry) => entry.record.path !== relativePath,
    )
    if (entries.length === 0) this.sessions.delete(sessionId)
    else this.sessions.set(sessionId, entries)
  }
}
