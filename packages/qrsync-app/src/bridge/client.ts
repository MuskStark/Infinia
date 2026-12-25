import type { CaptureFrame, HistoryItem, Region } from '../types.js'
import type { ToolResult } from './result.js'

/** One recorded model call the host replays to us via tool-input/tool-result (S-07 R27). */
export interface InitialCall {
  tool: string
  input: Record<string, unknown>
  result: ToolResult | null
}

/**
 * Everything the App may do goes through this one interface, so tests substitute a fake.
 * Tool calls go through the official MCP App bridge only — never fetch, never postMessage.
 */
export interface BridgeClient {
  /** The ui/initialize handshake is done. */
  ready: boolean
  locale: 'zh' | 'en'
  theme: 'light' | 'dark'
  /** First host-replayed tool-input/tool-result pair, when the App card opened on a model call. */
  initial?: InitialCall | null
  /** R1: registers a send session from a path or from text; exactly one source. */
  prepare(args: { path?: string; text?: string; fileName?: string; chunkSize?: number; ecc?: string }): Promise<ToolResult>
  /** R4: frame texts for playback positions `from … from+count−1`. */
  frames(args: { transferId: string; from: number; count: number }): Promise<ToolResult>
  /** R5/R6: releases the session; `played: true` records the SEND history row. */
  end(args: { transferId: string; played?: boolean }): Promise<ToolResult>
  /** R7 step 1. */
  saveOpen(args: { fileName: string; size: number; sha256?: string }): Promise<ToolResult>
  /** R7 step 2: one base64 slice, ≤ 512 KiB raw. */
  saveAppend(args: { saveId: string; dataBase64: string }): Promise<ToolResult>
  /** R7 step 3: verifies SHA-256 and writes the file into `directory`. */
  saveCommit(args: { saveId: string; directory: string }): Promise<ToolResult>
  /** R7 abort. */
  saveAbort(args: { saveId: string }): Promise<ToolResult>
  /** R10: newest first. */
  historyList(args: { limit?: number; offset?: number }): Promise<ToolResult>
  /** R10: deletes one row. */
  historyDelete(args: { id: string }): Promise<ToolResult>
  /** The host declared `infinia/pick-path` (S-07 R30a): the native pickers are offered. */
  canPickPath: boolean
  /** Asks the host to open the native picker; the chosen absolute path, or null when cancelled. */
  pickPath(kind: 'file' | 'directory'): Promise<string | null>
  /** The host declared `infinia/capture-frame` (S-07 R30b): the screen source is offered. */
  canCaptureFrame: boolean
  /**
   * One frame of the primary display; null when unavailable or failed. The
   * normalized `region` rides along when the App has one selected (R11) and
   * the host answers the already-cropped frame — omitted otherwise, so the
   * answer is the full screen. The answer's `jpeg` is a data URL or raw
   * JPEG bytes (R11, revision 2026-12-22) and `occluded` says whether the
   * main window covers the selected area (R14); missing → false.
   */
  captureFrame(region?: Region | null): Promise<CaptureFrame | null>
  /** The host declared `infinia/select-region` (R11, 2026-12-22): the full-screen picker is offered. */
  canSelectRegion: boolean
  /**
   * Asks the host to hide the main window and open its full-screen region
   * picker; answers the dragged normalized region, or null when the user
   * cancelled (Esc / blank click), the host denied, failed or answered
   * malformed (R11, revision 2026-12-22; E16f). May stay pending for minutes.
   */
  selectRegion(): Promise<Region | null>
  /**
   * Hides (`true`) or restores (`false`) the main window for the capture
   * (R11, revision 2026-12-22; E16g). Never throws: a refusal or a malformed
   * answer resolves quietly and the caller never branches on it.
   */
  hideForCapture(hidden: boolean): Promise<void>
  /** ui/message with a draft for the input box; rejects when the user declines. */
  tellAssistant(text: string): Promise<void>
}

/** The server's `prepare` answer, narrowed. */
export function preparedOf(data: Record<string, unknown>): {
  transferId: string
  fileName: string
  rawSize: number
  deflateSize: number
  totalChunks: number
  chunkSize: number
  sha256: string
} | null {
  const transferId = data['transferId']
  if (typeof transferId !== 'string') return null
  return {
    transferId,
    fileName: typeof data['fileName'] === 'string' ? data['fileName'] : '',
    rawSize: typeof data['rawSize'] === 'number' ? data['rawSize'] : 0,
    deflateSize: typeof data['deflateSize'] === 'number' ? data['deflateSize'] : 0,
    totalChunks: typeof data['totalChunks'] === 'number' ? data['totalChunks'] : 0,
    chunkSize: typeof data['chunkSize'] === 'number' ? data['chunkSize'] : 0,
    sha256: typeof data['sha256'] === 'string' ? data['sha256'] : '',
  }
}

/** The server's `history_list` answer, narrowed. */
export function historyOf(data: Record<string, unknown>): { items: HistoryItem[]; total: number } {
  const raw = data['items']
  const items = Array.isArray(raw)
    ? raw.filter((entry): entry is HistoryItem => isHistory(entry))
    : []
  return { items, total: typeof data['total'] === 'number' ? data['total'] : items.length }
}

function isHistory(entry: unknown): entry is HistoryItem {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    typeof (entry as HistoryItem).id === 'string' &&
    typeof (entry as HistoryItem).fileName === 'string' &&
    ((entry as HistoryItem).direction === 'send' || (entry as HistoryItem).direction === 'receive')
  )
}
