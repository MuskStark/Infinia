import type { BridgeClient } from '../bridge/client.js'
import { bytesToBase64 } from '../protocol.js'

/** The receive落盘 (specs/qrsync R15 via R7): `save_open` → `save_append` in
 *  ≤ 384 KiB raw slices → `save_commit` into a folder picked with
 *  `infinia/pick-path` (manual directory input as fallback); when neither a
 *  picker nor a path exists the bytes fall back to a browser download through
 *  a Blob URL anchor. */

export const SAVE_SLICE_BYTES = 384 * 1024

export type SaveOutcome =
  | { kind: 'saved'; path: string; bytes: number }
  | { kind: 'downloaded'; fileName: string; bytes: number }
  | { kind: 'failed'; code: string; message: string }

export interface SaveEnvironment {
  /** Offered when the host declared `infinia/pick-path`; null when it did not. */
  pickDirectory(): Promise<string | null>
  /** The user's manual directory input; empty means "no manual path". */
  manualDirectory: string
  /** The browser download fallback (Blob URL + anchor); injectable for tests. */
  downloadBlob(bytes: Uint8Array, fileName: string): void
}

/** The R7 three steps against the built-in server; returns the written path. */
export async function saveThroughHost(
  bridge: BridgeClient,
  args: { fileName: string; bytes: Uint8Array; sha256?: string; directory: string },
): Promise<SaveOutcome> {
  const open = await bridge.saveOpen({
    fileName: args.fileName,
    size: args.bytes.length,
    ...(args.sha256 === undefined ? {} : { sha256: args.sha256 }),
  })
  if (!open.ok) return { kind: 'failed', code: open.code, message: open.message }
  const saveId = open.data['saveId']
  if (typeof saveId !== 'string') return { kind: 'failed', code: 'ERROR_GENERIC', message: 'save_open returned no saveId' }
  for (let start = 0; start < args.bytes.length; start += SAVE_SLICE_BYTES) {
    const slice = args.bytes.subarray(start, Math.min(start + SAVE_SLICE_BYTES, args.bytes.length))
    const append = await bridge.saveAppend({ saveId, dataBase64: bytesToBase64(slice) })
    if (!append.ok) return { kind: 'failed', code: append.code, message: append.message }
  }
  const commit = await bridge.saveCommit({ saveId, directory: args.directory })
  if (!commit.ok) return { kind: 'failed', code: commit.code, message: commit.message }
  const path = commit.data['path']
  const bytes = commit.data['bytes']
  return {
    kind: 'saved',
    path: typeof path === 'string' ? path : '',
    bytes: typeof bytes === 'number' ? bytes : args.bytes.length,
  }
}

/**
 * Saves a verified receive: manual → pick → browser download (R15). The
 * typed directory wins, so a user who entered a path is never sent to the
 * system dialog (real-host finding: 「下载数据」 opened the folder dialog even
 * with a path filled in, and the App sat on a disabled button waiting for it).
 * `pickDirectory` resolves `null` when the host offers no picker.
 */
export async function saveReceived(
  bridge: BridgeClient,
  args: { fileName: string; bytes: Uint8Array; sha256?: string },
  environment: SaveEnvironment,
): Promise<SaveOutcome> {
  const typed = environment.manualDirectory.trim()
  const picked = typed === '' ? await environment.pickDirectory() : null
  const directory = typed !== '' ? typed : (picked ?? '')
  if (directory === '') {
    environment.downloadBlob(args.bytes, args.fileName)
    return { kind: 'downloaded', fileName: args.fileName, bytes: args.bytes.length }
  }
  return saveThroughHost(bridge, { ...args, directory })
}

/** The default browser download: an explicitly revoked Blob URL + anchor click. */
export function browserDownload(bytes: Uint8Array, fileName: string): void {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}
