/**
 * The save three-step and the history tools of the built-in `qrsync` server
 * (specs/qrsync R6/R7/R10): `save_open`/`save_append`/`save_commit`/
 * `save_abort`, `history_list`, `history_delete`. Commit re-verifies the
 * declared SHA-256 (mismatch → `SHA256_MISMATCH`, nothing written, session
 * kept), never overwrites (`<stem> (n)<ext>` with the smallest free n), and
 * writes through the injected `FsPort` atomically: a hidden temp file in the
 * target directory, then `rename`.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { addressPath, displayPath, lexicalPath } from '@infinia/v2-agent'
import { sha256Hex } from '@infinia/v2-qrsync-protocol'
import { randomBytes } from 'node:crypto'

import {
  HISTORY_DELETE_ARGUMENTS,
  HISTORY_LIST_ARGUMENTS,
  SAVE_ABORT_ARGUMENTS,
  SAVE_APPEND_ARGUMENTS,
  SAVE_COMMIT_ARGUMENTS,
  SAVE_OPEN_ARGUMENTS,
  QrsyncError,
} from './qrsync-tools.js'
import type { SaveEntry } from './qrsync-sessions.js'
import type { QrsyncRuntime } from './qrsync-handlers.js'
import { addressOf, parseArguments, rootOf, successResult } from './qrsync-answers.js'

/** Strip path separators and NUL; an emptied name falls back to `file`. */
function sanitizeFileName(fileName: string): string {
  const cleaned = fileName.replaceAll(/[/\\\0]/g, '').trim()
  return cleaned === '' ? 'file' : cleaned
}

/** `<stem> (n)<ext>` with the smallest n ≥ 1 that is free (R7: never overwrite). */
function collideFreeName(existing: ReadonlySet<string>, fileName: string): string {
  if (!existing.has(fileName)) return fileName
  const dot = fileName.lastIndexOf('.')
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName
  const ext = dot > 0 ? fileName.slice(dot) : ''
  for (let n = 1; ; n += 1) {
    const candidate = `${stem} (${n})${ext}`
    if (!existing.has(candidate)) return candidate
  }
}

export async function saveOpenDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(SAVE_OPEN_ARGUMENTS, rawArguments, 'save_open')
  const opened = runtime.saves.open(args.fileName, args.size, args.sha256?.toLowerCase() ?? null)
  if ('refusal' in opened) throw new QrsyncError('SAVE_CAPACITY', 'the save store is at capacity or the size exceeds its 64 MiB cap')
  const summary = `Save session opened for ${args.fileName} (${args.size} bytes)`
  return successResult(summary, { saveId: opened.entry.saveId })
}

function decodeBase64Chunk(value: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new QrsyncError('INVALID_ARGUMENTS', 'dataBase64 is not standard base64', { path: 'dataBase64' })
  }
  const decoded = Buffer.from(value, 'base64')
  // Re-encoding equality rejects sloppy leniency (whitespace, wrong padding).
  if (decoded.toString('base64') !== value) {
    throw new QrsyncError('INVALID_ARGUMENTS', 'dataBase64 is not canonical base64', { path: 'dataBase64' })
  }
  return new Uint8Array(decoded)
}

export async function saveAppendDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(SAVE_APPEND_ARGUMENTS, rawArguments, 'save_append')
  const entry = runtime.saves.get(args.saveId)
  if (entry === undefined) throw new QrsyncError('SESSION_NOT_FOUND', 'unknown or expired saveId')
  const chunk = decodeBase64Chunk(args.dataBase64)
  const appended = runtime.saves.append(args.saveId, chunk)
  if ('refusal' in appended) {
    throw new QrsyncError('SIZE_EXCEEDED', 'the append exceeds the declared size or the 512 KiB per-call cap')
  }
  const summary = `${chunk.length} bytes appended; ${appended.entry.bytes.length} of ${entry.size} received`
  return successResult(summary, { saveId: args.saveId, received: appended.entry.bytes.length })
}

export async function saveCommitDone(
  runtime: QrsyncRuntime,
  rawArguments: Record<string, unknown>,
  _signal: AbortSignal,
  sessionId: string | null,
): Promise<CallToolResult> {
  const args = parseArguments(SAVE_COMMIT_ARGUMENTS, rawArguments, 'save_commit')
  const entry = runtime.saves.get(args.saveId)
  if (entry === undefined) throw new QrsyncError('SESSION_NOT_FOUND', 'unknown or expired saveId')
  // R7: a declared digest that differs writes nothing and keeps the session.
  const actualSha256 = sha256Hex(entry.bytes)
  if (entry.declaredSha256 !== null && entry.declaredSha256 !== actualSha256) {
    throw new QrsyncError('SHA256_MISMATCH', 'the received bytes do not match the declared SHA-256')
  }
  const address = addressOf(args.directory)
  const root = await rootOf(runtime, sessionId, args.directory)
  const engineDir = lexicalPath(addressPath(args.directory).path)
  const fileName = sanitizeFileName(entry.fileName)
  let finalName: string
  try {
    const entries = await runtime.fs.listDir(root, engineDir === '' ? '.' : engineDir)
    finalName = collideFreeName(new Set(entries.map((item) => item.name)), fileName)
  } catch {
    // A missing (or unreadable) directory cannot collide; the write creates it.
    finalName = fileName
  }
  const engineDirPrefix = engineDir === '' ? '' : `${engineDir}/`
  const finalPath = `${engineDirPrefix}${finalName}`
  try {
    const tempPath = `${engineDirPrefix}.${finalName}.${randomBytes(4).toString('hex')}.tmp`
    await runtime.fs.writeBytes(root, tempPath, entry.bytes)
    try {
      await runtime.fs.rename(root, tempPath, finalPath)
    } catch (renameError) {
      await runtime.fs.remove(root, tempPath).catch(() => {})
      throw renameError
    }
  } catch (error) {
    throw new QrsyncError('WRITE_FAILED', `writing ${displayPath(address, finalPath)} failed`)
  }
  await runtime.history.record({
    direction: 'receive',
    fileName,
    size: entry.bytes.length,
    chunks: entry.appends,
    sha256: actualSha256,
    ...(args.source === undefined ? {} : { source: args.source }),
    ...(args.durationMs === undefined ? {} : { durationMs: args.durationMs }),
  })
  runtime.saves.drop(args.saveId)
  const summary = `Wrote ${entry.bytes.length} bytes to ${displayPath(address, finalPath)}`
  return successResult(summary, {
    path: displayPath(address, finalPath),
    bytes: entry.bytes.length,
    fileName: finalName,
  })
}

export async function saveAbortDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(SAVE_ABORT_ARGUMENTS, rawArguments, 'save_abort')
  if (!runtime.saves.drop(args.saveId)) throw new QrsyncError('SESSION_NOT_FOUND', 'unknown or expired saveId')
  return successResult('Save session dropped', { aborted: true })
}

export async function historyListDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(HISTORY_LIST_ARGUMENTS, rawArguments, 'history_list')
  const limit = Math.min(Math.max(args.limit ?? 50, 1), 200)
  const offset = args.offset ?? 0
  const listed = await runtime.history.list(limit, offset)
  const summary = `${listed.items.length} of ${listed.total} transfer(s)`
  return successResult(summary, { items: listed.items, total: listed.total })
}

export async function historyDeleteDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(HISTORY_DELETE_ARGUMENTS, rawArguments, 'history_delete')
  if (!(await runtime.history.delete(args.id))) {
    throw new QrsyncError('HISTORY_NOT_FOUND', `no history row with id ${args.id}`)
  }
  return successResult('History row deleted', { deleted: true })
}

/** Exposed for the tests' assertions on the collision rule. */
export { collideFreeName, sanitizeFileName }
export type { SaveEntry }
