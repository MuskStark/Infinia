/// <reference types="node" />

import { constants as fsConstants, promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'

import type {
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsPort,
  FsReadOptions,
  FsWriteResult,
} from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'

/**
 * Node filesystem implementation of `FsPort` (card R2.3): every path is
 * resolved against the method's `root` and validated after resolving real
 * symbolic links, so `..`, absolute paths and links cannot escape the root
 * (`PATH_OUTSIDE_ROOT`); link cycles raise `PATH_CYCLE`; missing paths raise
 * `NOT_FOUND` (or resolve `null` from `stat`, per the port contract). Writes
 * additionally refuse a symbolic link as their final component, dangling
 * links included, which would otherwise let the kernel create the file at
 * the link's outside target (specs/excel R27〔2026-12-29 补 · 安全审查〕).
 */

const READ_CHUNK_BYTES = 64 * 1024
/** NUL byte within this prefix marks the file as binary (port contract). */
const BINARY_SNIFF_BYTES = 8192
/**
 * Create/truncate open of the write paths. `O_NOFOLLOW` turns a final
 * component swapped to a symbolic link between the refusal check and the
 * open into `ELOOP`, mapped back to `PATH_OUTSIDE_ROOT`.
 */
const WRITE_OPEN_FLAGS =
  fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW

interface ResolvedLocation {
  rootReal: string
  absolute: string
}

function errnoOf(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

function isInsideRoot(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate)
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

function rejectOutside(rootReal: string, candidate: string): void {
  if (!isInsideRoot(rootReal, candidate)) {
    throw new AdapterError('PATH_OUTSIDE_ROOT', `'${candidate}' resolves outside root '${rootReal}'`)
  }
}

/** The deepest existing ancestor of `target`, as a real (symlink-free) path. */
async function realAncestor(target: string): Promise<string> {
  let current = target
  for (;;) {
    try {
      return await fs.realpath(current)
    } catch (err) {
      const code = errnoOf(err)
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err
      const parent = path.dirname(current)
      if (parent === current) throw err
      current = parent
    }
  }
}

/**
 * Resolve `target` against `root` and prove it stays inside: realpath the
 * whole path when it exists; otherwise realpath the deepest existing
 * ancestor and keep the (already normalized) remainder lexically. Missing
 * roots are `NOT_FOUND`, link cycles `PATH_CYCLE`, escapes outside the root
 * `PATH_OUTSIDE_ROOT`.
 */
async function realRoot(root: string): Promise<string> {
  try {
    return await fs.realpath(root)
  } catch (err) {
    if (errnoOf(err) === 'ENOENT') {
      throw new AdapterError('NOT_FOUND', `root '${root}' does not exist`)
    }
    throw err
  }
}

async function resolveInsideRoot(root: string, target: string): Promise<ResolvedLocation> {
  const rootReal = await realRoot(root)
  const lexical = path.resolve(rootReal, target)
  let absolute: string
  try {
    absolute = await fs.realpath(lexical)
  } catch (err) {
    const code = errnoOf(err)
    if (code === 'ELOOP') {
      throw new AdapterError('PATH_CYCLE', `'${target}' contains a symbolic-link cycle`)
    }
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw err
    const ancestor = await realAncestor(lexical)
    const ancestorReal = await fs.realpath(ancestor)
    absolute = path.join(ancestorReal, path.relative(ancestor, lexical))
  }
  rejectOutside(rootReal, absolute)
  return { rootReal, absolute }
}

/** Map open/read failures on a missing path to `NOT_FOUND`. */
function mapMissing(err: unknown, target: string): never {
  const code = errnoOf(err)
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
    throw new AdapterError('NOT_FOUND', `'${target}' does not name a readable file`)
  }
  throw err
}

/**
 * 〔2026-12-29 补 · 安全审查〕A create/truncate write must not traverse a
 * symbolic link in its final component: when the target does not exist,
 * `resolveInsideRoot` only real-paths the deepest existing ancestor and
 * rejoins the remainder lexically, so the kernel would follow a dangling
 * link and create the file at its — possibly outside — target. The `lstat`
 * check refuses any link that is still the final component after resolution
 * with `PATH_OUTSIDE_ROOT`; a link that fully resolves inside the root lands
 * on its real target and stays writable, unchanged.
 */
async function refuseFinalSymlink(target: string, absolute: string): Promise<void> {
  let stats
  try {
    stats = await fs.lstat(absolute)
  } catch (err) {
    if (errnoOf(err) === 'ENOENT') return // fresh file: nothing to follow
    throw err
  }
  if (stats.isSymbolicLink()) {
    throw new AdapterError('PATH_OUTSIDE_ROOT', `'${target}' is a symbolic link, which writes refuse`)
  }
}

/** The write open: `O_NOFOLLOW` backs the refusal check against races. */
function openForWrite(absolute: string, target: string): Promise<FileHandle> {
  return fs.open(absolute, WRITE_OPEN_FLAGS, 0o666).catch((err: unknown) => {
    if (errnoOf(err) === 'ELOOP') {
      throw new AdapterError('PATH_OUTSIDE_ROOT', `'${target}' is a symbolic link, which writes refuse`)
    }
    throw err
  })
}

async function readFile(root: string, filePath: string, options?: FsReadOptions): Promise<FileReadResult> {
  const { absolute } = await resolveInsideRoot(root, filePath)
  const handle = await fs.open(absolute, 'r').catch((err: unknown) => mapMissing(err, filePath))
  try {
    const stats = await handle.stat()
    if (stats.isDirectory()) {
      throw new AdapterError('NOT_FOUND', `'${filePath}' is a directory, not a file`)
    }
    const limit = options?.maxBytes ?? Number.POSITIVE_INFINITY
    const chunks: Buffer[] = []
    let read = 0
    const buffer = Buffer.alloc(READ_CHUNK_BYTES)
    while (read < limit) {
      const want = Math.min(READ_CHUNK_BYTES, limit - read)
      const { bytesRead } = await handle.read(buffer, 0, want, read)
      if (bytesRead === 0) break
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
      read += bytesRead
      if (bytesRead < want) break
    }
    const collected = Buffer.concat(chunks)
    const truncated = collected.length < stats.size
    const binary = collected.subarray(0, Math.min(collected.length, BINARY_SNIFF_BYTES)).includes(0)
    if (binary) {
      return { content: '', binary: true, truncated, size: stats.size }
    }
    return { content: collected.toString('utf8'), binary: false, truncated, size: stats.size }
  } finally {
    await handle.close()
  }
}

async function readBytes(root: string, filePath: string, options?: FsReadOptions): Promise<FileBytesReadResult> {
  const { absolute } = await resolveInsideRoot(root, filePath)
  const handle = await fs.open(absolute, 'r').catch((err: unknown) => mapMissing(err, filePath))
  try {
    const stats = await handle.stat()
    if (stats.isDirectory()) {
      throw new AdapterError('NOT_FOUND', `'${filePath}' is a directory, not a file`)
    }
    const limit = options?.maxBytes ?? Number.POSITIVE_INFINITY
    const chunks: Buffer[] = []
    let read = 0
    const buffer = Buffer.alloc(READ_CHUNK_BYTES)
    while (read < limit) {
      const want = Math.min(READ_CHUNK_BYTES, limit - read)
      const { bytesRead } = await handle.read(buffer, 0, want, read)
      if (bytesRead === 0) break
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
      read += bytesRead
      if (bytesRead < want) break
    }
    const collected = Buffer.concat(chunks)
    return { bytes: new Uint8Array(collected), truncated: collected.length < stats.size, size: stats.size }
  } finally {
    await handle.close()
  }
}

async function writeFile(root: string, filePath: string, content: string): Promise<FsWriteResult> {
  const { absolute } = await resolveInsideRoot(root, filePath)
  await refuseFinalSymlink(filePath, absolute)
  // Parent dirs are created under the verified existing ancestor only.
  await fs.mkdir(path.dirname(absolute), { recursive: true })
  const handle = await openForWrite(absolute, filePath)
  try {
    const { bytesWritten } = await handle.write(Buffer.from(content, 'utf8'))
    return { bytesWritten }
  } finally {
    await handle.close()
  }
}

/** Raw byte write, same containment and parent-creation contract as `writeFile`. */
async function writeBytes(root: string, filePath: string, bytes: Uint8Array): Promise<FsWriteResult> {
  const { absolute } = await resolveInsideRoot(root, filePath)
  await refuseFinalSymlink(filePath, absolute)
  await fs.mkdir(path.dirname(absolute), { recursive: true })
  const handle = await openForWrite(absolute, filePath)
  try {
    const { bytesWritten } = await handle.write(Buffer.from(bytes))
    return { bytesWritten }
  } finally {
    await handle.close()
  }
}

async function listDir(root: string, dirPath: string): Promise<FsEntry[]> {
  const { absolute } = await resolveInsideRoot(root, dirPath)
  const dirents = await fs.readdir(absolute, { withFileTypes: true }).catch((err: unknown) =>
    mapMissing(err, dirPath),
  )
  const entries: FsEntry[] = []
  for (const dirent of dirents) {
    if (dirent.isSymbolicLink()) {
      entries.push({ name: dirent.name, kind: 'symlink' })
    } else if (dirent.isDirectory()) {
      entries.push({ name: dirent.name, kind: 'directory' })
    } else if (dirent.isFile()) {
      const stats = await fs.stat(path.join(absolute, dirent.name))
      entries.push({ name: dirent.name, kind: 'file', size: stats.size })
    } else {
      entries.push({ name: dirent.name, kind: 'other' })
    }
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return entries
}

async function stat(root: string, target: string): Promise<FileStat | null> {
  const { absolute } = await resolveInsideRoot(root, target)
  try {
    const stats = await fs.stat(absolute)
    // `mtimeMs` feeds the workspace snapshot comparison (S-15 R32〔2026-12-03
    // 补〕): changed mtimes mark a file as a change candidate without a read.
    if (stats.isDirectory()) return { kind: 'directory', size: 0, mtimeMs: stats.mtimeMs }
    if (stats.isFile()) return { kind: 'file', size: stats.size, mtimeMs: stats.mtimeMs }
    return { kind: 'other', size: 0 }
  } catch (err) {
    if (errnoOf(err) === 'ENOENT') return null
    throw err
  }
}

async function normalize(root: string, target: string): Promise<string> {
  const { rootReal, absolute } = await resolveInsideRoot(root, target)
  const rel = path.relative(rootReal, absolute)
  return rel === '' ? '.' : rel
}

async function rename(root: string, from: string, to: string): Promise<void> {
  const { absolute: fromAbsolute } = await resolveInsideRoot(root, from)
  const { absolute: toAbsolute } = await resolveInsideRoot(root, to)
  try {
    await fs.rename(fromAbsolute, toAbsolute)
  } catch (err) {
    if (errnoOf(err) === 'ENOENT' || errnoOf(err) === 'ENOTDIR') {
      throw new AdapterError('NOT_FOUND', `'${from}' does not exist`)
    }
    throw err
  }
}

/**
 * Exclusive hard-link publish (specs/qrsync R7〔2026-12-29 补 · 安全审查〕):
 * link(2) creates `to` only when the name does not exist and never follows
 * or replaces it — an existing name, a symbolic link included, fails with
 * `EEXIST`, mapped to `ALREADY_EXISTS`. A missing endpoint is `NOT_FOUND`;
 * a directory source is `IS_DIRECTORY`.
 */
async function link(root: string, from: string, to: string): Promise<void> {
  const { absolute: fromAbsolute } = await resolveInsideRoot(root, from)
  const { absolute: toAbsolute } = await resolveInsideRoot(root, to)
  try {
    await fs.link(fromAbsolute, toAbsolute)
  } catch (err) {
    if (errnoOf(err) === 'EEXIST') {
      throw new AdapterError('ALREADY_EXISTS', `'${to}' already exists`)
    }
    if (errnoOf(err) === 'ENOENT' || errnoOf(err) === 'ENOTDIR') {
      throw new AdapterError('NOT_FOUND', `'${from}' or '${to}' does not exist`)
    }
    if (errnoOf(err) === 'EPERM') {
      throw new AdapterError('IS_DIRECTORY', `'${from}' is a directory, not a linkable file`)
    }
    throw err
  }
}

/**
 * Removes `target`. 〔2026-12-13 补 · 代码审查〕 a symbolic link is removed
 * AS A LINK: only its parent directory is resolved for real (and proven to
 * lie inside the root), the final component is never followed — removing
 * the link's target tree, inside the root or outside it, was destructive
 * beyond what "remove this path" names. Every other path keeps the full
 * real-path validation of `resolveInsideRoot`.
 */
async function remove(root: string, target: string): Promise<void> {
  const rootReal = await realRoot(root)
  const lexical = path.resolve(rootReal, target)
  const entry = path.basename(lexical)
  if (lexical !== rootReal && entry !== '' && entry !== '.' && entry !== '..') {
    let parentReal: string
    try {
      parentReal = await fs.realpath(path.dirname(lexical))
    } catch (err) {
      if (errnoOf(err) === 'ENOENT' || errnoOf(err) === 'ENOTDIR') {
        throw new AdapterError('NOT_FOUND', `'${target}' does not exist in root '${root}'`)
      }
      throw err
    }
    rejectOutside(rootReal, parentReal)
    let stats
    try {
      stats = await fs.lstat(lexical)
    } catch (err) {
      if (errnoOf(err) === 'ENOENT') {
        throw new AdapterError('NOT_FOUND', `'${target}' does not exist in root '${root}'`)
      }
      throw err
    }
    if (stats.isSymbolicLink()) {
      await fs.unlink(lexical)
      return
    }
  }
  const { rootReal: validatedRoot, absolute } = await resolveInsideRoot(root, target)
  if (absolute === validatedRoot) {
    throw new AdapterError('IS_DIRECTORY', 'cannot remove the root itself')
  }
  try {
    // A whole directory tree goes with the file case (S-15 R35 revert).
    await fs.rm(absolute, { recursive: true })
  } catch (err) {
    if (errnoOf(err) === 'ENOENT') {
      throw new AdapterError('NOT_FOUND', `'${target}' does not exist in root '${root}'`)
    }
    throw err
  }
}

/** The node `fs/promises` implementation of the filesystem port. */
export function createNodeFsPort(): FsPort {
  return {
    readFile: (root, filePath, options) => readFile(root, filePath, options),
    readBytes: (root, filePath, options) => readBytes(root, filePath, options),
    writeFile,
    writeBytes,
    listDir,
    stat,
    normalize,
    rename,
    link,
    remove,
  }
}
