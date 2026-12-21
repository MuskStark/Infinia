/** Shared receive-tab shapes (specs/qrsync R14–R16). */

export interface ReceiveResult {
  readonly fileName: string
  readonly bytes: Uint8Array
  readonly sha256: string
  readonly sha256Ok: boolean
  readonly chunks: number
}

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; path: string }
  | { kind: 'downloaded' }
  | { kind: 'failed'; message: string }

export interface FocusStats {
  readonly fileName: string | null
  readonly recovered: number
  readonly totalChunks: number | null
  readonly awaitingMeta: boolean
}
