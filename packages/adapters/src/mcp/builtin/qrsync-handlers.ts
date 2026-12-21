/**
 * Tool-call handling of the built-in `qrsync` server (specs/qrsync 接口
 * table): the dispatch, the R1/R2/R3/R4/R5 `prepare`/`frames`/`end` tools and
 * the error answer. The save three-step and the history tools live in
 * `qrsync-save.ts`; the shared answer plumbing in `qrsync-answers.ts`.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { FsPort } from '@infinia/v2-protocol'
import { addressPath, isAbsolutePath } from '@infinia/v2-agent'
import { clampChunkSize, frameAt, preparePayload, utf8Encode } from '@infinia/v2-qrsync-protocol'
import { randomBytes } from 'node:crypto'

import {
  END_ARGUMENTS,
  FRAMES_ARGUMENTS,
  PREPARE_ARGUMENTS,
  QrsyncError,
  type QrsyncToolName,
} from './qrsync-tools.js'
import type { SaveSessions, SendSessions } from './qrsync-sessions.js'
import type { QrsyncHistory } from './qrsync-history.js'
import {
  bareMessageOf,
  errorResult,
  parseArguments,
  rootOf,
  successResult,
} from './qrsync-answers.js'
import {
  historyDeleteDone,
  historyListDone,
  saveAbortDone,
  saveAppendDone,
  saveCommitDone,
  saveOpenDone,
} from './qrsync-save.js'

const PAYLOAD_BYTES_CAP = 64 * 1024 * 1024
const FRAMES_MAX_COUNT = 500

/** Per-level chunk-size caps (specs/qrsync R3): L / M / Q / H. */
const ECC_CHUNK_CAPS: Record<string, number> = { L: 2300, M: 1800, Q: 1250, H: 950 }

/** What one built-in server instance closes over. */
export interface QrsyncRuntime {
  readonly fs: FsPort
  readonly resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  readonly sends: SendSessions
  readonly saves: SaveSessions
  readonly history: QrsyncHistory
}

/**
 * The builtin's `reachesOutside` declaration (S-07 R11 修订, like excel
 * R37): true as soon as one of this call's path arguments is absolute.
 */
export function qrsyncReachesOutside(tool: string, args: unknown): boolean {
  if (typeof args !== 'object' || args === null) return false
  const fields = args as Record<string, unknown>
  if (tool === 'prepare') return typeof fields['path'] === 'string' && isAbsolutePath(fields['path'])
  if (tool === 'save_commit') return typeof fields['directory'] === 'string' && isAbsolutePath(fields['directory'])
  return false
}

/** A prepare port failure keeps its meaning (NOT_FOUND → FILE_NOT_FOUND). */
function mapPreparePortError(error: unknown): never {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : ''
  if (code === 'NOT_FOUND' || code === 'PATH_OUTSIDE_ROOT' || code === 'PATH_CYCLE') {
    const resolved = code === 'NOT_FOUND' ? 'FILE_NOT_FOUND' : 'PATH_OUTSIDE_ROOT'
    throw new QrsyncError(resolved, bareMessageOf(error, resolved))
  }
  throw error
}

async function prepareDone(
  runtime: QrsyncRuntime,
  rawArguments: Record<string, unknown>,
  sessionId: string | null,
): Promise<CallToolResult> {
  const args = parseArguments(PREPARE_ARGUMENTS, rawArguments, 'prepare')
  const given = (args.path !== undefined ? 1 : 0) + (args.text !== undefined ? 1 : 0)
  if (given === 2) {
    throw new QrsyncError('INVALID_ARGUMENTS', "give exactly one source: 'path' or 'text', not both", { path: 'path' })
  }
  if (given === 0) {
    throw new QrsyncError('INVALID_ARGUMENTS', "give exactly one source: 'path' or 'text'", { path: 'source' })
  }
  const fileName = args.fileName === undefined || args.fileName === '' ? 'note.txt' : args.fileName
  let raw: Uint8Array
  if (args.text !== undefined) {
    raw = utf8Encode(args.text)
    if (raw.length > PAYLOAD_BYTES_CAP) {
      throw new QrsyncError('PAYLOAD_TOO_LARGE', 'the text exceeds the 64 MiB payload cap')
    }
  } else {
    const source = args.path ?? ''
    let root: string
    try {
      // R32a: a relative source resolves the CALL's workspace, per session.
      root = await rootOf(runtime, sessionId, source)
      const stat = await runtime.fs.stat(root, addressPath(source).path)
      if (stat === null || stat.kind !== 'file') throw new QrsyncError('FILE_NOT_FOUND', `no file at ${source}`)
      if (stat.size > PAYLOAD_BYTES_CAP) {
        throw new QrsyncError('FILE_TOO_LARGE', `${source} exceeds the 64 MiB payload cap`)
      }
      const read = await runtime.fs.readBytes(root, addressPath(source).path, { maxBytes: PAYLOAD_BYTES_CAP + 1 })
      if (read.truncated) throw new QrsyncError('FILE_TOO_LARGE', `${source} exceeds the 64 MiB payload cap`)
      raw = read.bytes
    } catch (error) {
      mapPreparePortError(error)
    }
  }
  const eccCap = ECC_CHUNK_CAPS[args.ecc ?? 'M'] ?? 2300
  const chunkSize = Math.min(clampChunkSize(args.chunkSize ?? 600), eccCap)
  const prepared = preparePayload(raw, fileName, chunkSize, randomBytes(6).toString('hex'))
  const entry = runtime.sends.register(prepared)
  const summary =
    `Prepared ${prepared.fileName}: ${prepared.rawSize} bytes → ${prepared.deflateSize} deflated, ` +
    `${prepared.totalChunks} chunks of ${prepared.chunkSize} bytes`
  return successResult(summary, {
    transferId: entry.transferId,
    fileName: prepared.fileName,
    rawSize: prepared.rawSize,
    deflateSize: prepared.deflateSize,
    totalChunks: prepared.totalChunks,
    chunkSize: prepared.chunkSize,
    sha256: prepared.sha256,
  })
}

async function framesDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(FRAMES_ARGUMENTS, rawArguments, 'frames')
  const entry = runtime.sends.get(args.transferId)
  if (entry === undefined) throw new QrsyncError('SESSION_NOT_FOUND', 'unknown or expired transferId')
  const count = Math.min(args.count, FRAMES_MAX_COUNT)
  const frames: string[] = []
  for (let position = args.from; position < args.from + count; position += 1) {
    frames.push(frameAt(entry.prepared, position))
  }
  const summary = `${frames.length} frame(s) from position ${args.from}`
  return successResult(summary, {
    transferId: args.transferId,
    from: args.from,
    totalChunks: entry.prepared.totalChunks,
    frames,
  })
}

async function endDone(runtime: QrsyncRuntime, rawArguments: Record<string, unknown>): Promise<CallToolResult> {
  const args = parseArguments(END_ARGUMENTS, rawArguments, 'end')
  const entry = runtime.sends.get(args.transferId)
  if (entry === undefined) throw new QrsyncError('SESSION_NOT_FOUND', 'unknown or expired transferId')
  let recorded = false
  if (args.played === true) {
    await runtime.history.record({
      direction: 'send',
      fileName: entry.prepared.fileName,
      size: entry.prepared.rawSize,
      chunks: entry.prepared.totalChunks,
      sha256: entry.prepared.sha256,
    })
    recorded = true
  }
  runtime.sends.end(args.transferId)
  return successResult(recorded ? 'Session released; send recorded' : 'Session released', { ended: true, recorded })
}

/** Validate, dispatch, and never throw — every failure is an error answer. */
export async function runTool(
  name: QrsyncToolName,
  rawArguments: Record<string, unknown>,
  runtime: QrsyncRuntime,
  signal: AbortSignal,
  sessionId: string | null,
): Promise<CallToolResult> {
  try {
    switch (name) {
      case 'prepare':
        return await prepareDone(runtime, rawArguments, sessionId)
      case 'frames':
        return await framesDone(runtime, rawArguments)
      case 'end':
        return await endDone(runtime, rawArguments)
      case 'save_open':
        return await saveOpenDone(runtime, rawArguments)
      case 'save_append':
        return await saveAppendDone(runtime, rawArguments)
      case 'save_commit':
        return await saveCommitDone(runtime, rawArguments, signal, sessionId)
      case 'save_abort':
        return await saveAbortDone(runtime, rawArguments)
      case 'history_list':
        return await historyListDone(runtime, rawArguments)
      case 'history_delete':
        return await historyDeleteDone(runtime, rawArguments)
    }
  } catch (error) {
    return errorResult(error)
  }
}
