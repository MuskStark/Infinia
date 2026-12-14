import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { DataError } from '@infinia/v2-agent'
import type { Logger } from '@infinia/v2-protocol'

/** The app logger does not exist yet when the move runs; this one writes to stderr. */
export const bootDataDirLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: (message, fields) => console.error(`[infinia] ${message}`, fields),
  error: (message, fields) => console.error(`[infinia] ${message}`, fields),
  child: () => bootDataDirLogger,
}

/**
 * Changing the data directory (specs/settings R42, card 灰色设置
 * 〔2026-12-13 补〕). The setting lives in the store, and the store lives in
 * the data directory, so the choice cannot be read from where it points: it
 * is a request file in the BASE directory (the default data directory or the
 * explicit `--data-dir`), applied at boot before the store opens.
 *
 *   migrate-data-dir.json        {dir}  the request — written by the route
 *   data-directory.json          {dir}  the pointer — where the data is now
 *   migrate-data-dir.failed.json {dir, message}  the last request that failed
 *
 * A migration copies the whole tree (the old copy stays as a fallback: a
 * target on an unmounted volume makes the next boot fall back to it) and
 * never moves data into its own subtree or out of one.
 */

const REQUEST_FILE = 'migrate-data-dir.json'
const POINTER_FILE = 'data-directory.json'
const FAILED_FILE = 'migrate-data-dir.failed.json'
const META_FILES: readonly string[] = [REQUEST_FILE, POINTER_FILE, FAILED_FILE]
const DATABASE_FILE = 'infinia.sqlite'

export interface DataDirectoryState {
  /** The directory the data will move to at the next boot; `null` = none. */
  pending: string | null
  /** Why the last move failed; `null` = no failed move on record. */
  error: string | null
}

interface DirRecord {
  dir?: unknown
  message?: unknown
}

function readRecord(path: string): DirRecord | null {
  if (!existsSync(path)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? (parsed as DirRecord) : null
  } catch {
    return null
  }
}

function validDir(record: DirRecord | null): string | null {
  return typeof record?.dir === 'string' && isAbsolute(record.dir) ? record.dir : null
}

/** `inner` is `outer` itself or somewhere below it. */
function within(outer: string, inner: string): boolean {
  const rel = relative(resolve(outer), resolve(inner))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function copyTree(from: string, to: string, relativePath: string): number {
  const source = relativePath === '' ? from : join(from, relativePath)
  let copied = 0
  for (const name of readdirSync(source)) {
    if (relativePath === '' && META_FILES.includes(name)) continue
    const rel = relativePath === '' ? name : `${relativePath}/${name}`
    if (statSync(join(source, name)).isDirectory()) {
      mkdirSync(join(to, rel), { recursive: true })
      copied += copyTree(from, to, rel)
      continue
    }
    copyFileSync(join(source, name), join(to, rel))
    copied += 1
  }
  return copied
}

/** A directory that holds (or will hold) the store. */
function holdsDatabase(dir: string): boolean {
  return existsSync(join(dir, DATABASE_FILE))
}

/**
 * The boot decision: apply a pending move, then follow the pointer. A failed
 * move or a pointer whose data is gone falls back to the base directory —
 * the app starts either way and says so through {@link readDataDirectoryState}.
 */
export function resolveDataDir(base: string, logger?: Logger): string {
  const request = validDir(readRecord(join(base, REQUEST_FILE)))
  if (request !== null) {
    const pointed = validDir(readRecord(join(base, POINTER_FILE)))
    const current = pointed !== null && holdsDatabase(pointed) ? pointed : base
    try {
      if (within(current, request) || within(request, current)) {
        throw new DataError('UNPROCESSABLE_DATA_DIRECTORY', 'the new data directory must not contain, or sit inside, the current one')
      }
      mkdirSync(request, { recursive: true })
      copyTree(current, request, '')
      writeFileSync(join(base, POINTER_FILE), JSON.stringify({ dir: request }), 'utf8')
      rmSync(join(base, FAILED_FILE), { force: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      writeFileSync(join(base, FAILED_FILE), JSON.stringify({ dir: request, message }), 'utf8')
      logger?.warn('data directory move failed; the previous directory stays in use', { target: request, message })
    }
    unlinkSync(join(base, REQUEST_FILE))
  }
  const pointer = validDir(readRecord(join(base, POINTER_FILE)))
  if (pointer !== null && holdsDatabase(pointer)) return pointer
  if (pointer !== null) logger?.warn('data directory from the pointer is missing; falling back to the base directory', { target: pointer })
  return base
}

/** The page's view of a requested move (specs/web R92 修订). */
export function readDataDirectoryState(base: string): DataDirectoryState {
  const failed = readRecord(join(base, FAILED_FILE)) ?? {}
  return {
    pending: validDir(readRecord(join(base, REQUEST_FILE))),
    error: typeof failed.message === 'string' ? failed.message : null,
  }
}

function refuse(message: string): never {
  throw new DataError('UNPROCESSABLE_DATA_DIRECTORY', message)
}

/**
 * Records `POST /api/v1/data/directory`: the move itself runs at the next
 * boot ({@link resolveDataDir}); the route answers `restartRequired`.
 */
export function requestDataDirMove(base: string, current: string, target: string): void {
  if (!isAbsolute(target)) refuse('the data directory must be an absolute path')
  if (within(target, current) || within(current, target)) {
    refuse('the new data directory must not contain, or sit inside, the current one')
  }
  try {
    mkdirSync(target, { recursive: true })
  } catch (error) {
    refuse(`the directory cannot be created: ${error instanceof Error ? error.message : String(error)}`)
  }
  const probe = join(target, `.infinia-write-probe-${process.pid}`)
  try {
    writeFileSync(probe, '', 'utf8')
  } catch (error) {
    refuse(`the directory is not writable: ${error instanceof Error ? error.message : String(error)}`)
  }
  rmSync(probe, { force: true })
  writeFileSync(join(base, REQUEST_FILE), JSON.stringify({ dir: resolve(target) }), 'utf8')
}
