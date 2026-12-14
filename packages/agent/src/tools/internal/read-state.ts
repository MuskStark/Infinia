/**
 * Read-file state and the stale-edit guard (card C9, specs/tools/builtin.md
 * 〔2026-12-04 补〕; design after ZCode v2 `tool/17-read-file-state-resume.md`,
 * written fresh): the model must have read a file through `read-file` before
 * edit-file or write-file touches it, and the file must not have changed on
 * disk since that read. Pure contracts only — the map is an in-memory
 * per-session-runtime table (one entry per file; a later read/write/edit
 * overwrites the previous one) and carries no persistence: after a restart,
 * a compaction or any other new session runtime it starts empty, so the
 * model must re-read (resume/compaction rebuilds are a later card).
 */

/** One file's recorded read: the full-content hash plus the view description. */
export interface ReadFileState {
  /** SHA-256 (lowercase hex) of the file's FULL content at record time. */
  sha256: string
  /** File mtime in epoch ms, when the port provides one. Informational: the guard compares hashes. */
  mtimeMs?: number
  /** The model's view was a line window, not the whole file. */
  partial: boolean
  /** Line count of the FULL file at record time. */
  lines: number
  /** Record time in epoch ms, stamped by the session clock. */
  readAt: number
}

/** What a successful read/write/edit records; the map stamps `readAt`. */
export type ReadFileStateDraft = Omit<ReadFileState, 'readAt'>

/** The session-runtime read-state table, one entry per keyed file. */
export interface ReadFileStateMap {
  /** Record (or overwrite) the state for one file key. */
  record(key: string, draft: ReadFileStateDraft): void
  /** The latest recorded state for the key, `undefined` when never read. */
  get(key: string): ReadFileState | undefined
  /** Drop every entry (a fresh runtime, or a caller-forced re-read). */
  clear(): void
}

/** Map key for a resolved file: root-scoped so granted roots cannot collide. */
export function readStateKey(root: string, path: string): string {
  return `${root}\u0000${path}`
}

/**
 * The per-session-runtime table. `now` supplies the `readAt` stamps — the
 * runner's construction site passes the session clock; the default keeps
 * direct map tests free of clock concerns.
 */
export function createReadFileStateMap(now: () => number = () => 0): ReadFileStateMap {
  const byKey = new Map<string, ReadFileState>()
  return {
    record(key, draft) {
      byKey.set(key, { ...draft, readAt: now() })
    },
    get: (key) => byKey.get(key),
    clear: () => byKey.clear(),
  }
}

/** The refusal codes of the stale-edit guard (builtin.md 〔2026-12-04 补〕). */
export const READ_STATE_ERROR_CODES = {
  /** The file has no read record (or the record is a partial view on edit). */
  fileNotRead: 'FILE_NOT_READ',
  /** The file's content changed on disk since the recorded read. */
  fileStale: 'FILE_STALE',
} as const

/** A refusal returned to the model, in the `ToolResult` error shape. */
export interface ReadStateRefusal {
  code: string
  message: string
}

export interface ReadStateGuardInput {
  /** The raw path as the invocation carried it, for the message. */
  path: string
  /** The recorded state; `undefined` when the file was never read. */
  state: ReadFileState | undefined
  /** SHA-256 of the file's FULL current content, read fresh by the caller. */
  currentSha256: string
  /** edit-file requires a full (non-partial) view; write-file accepts a windowed read. */
  requireFullView: boolean
}

/**
 * The stale-edit guard (builtin.md 〔2026-12-04 补〕): `FILE_NOT_READ` when
 * the file has no read record — or, for edit-file, when the record is a
 * partial (windowed) view — and `FILE_STALE` when the current content hash
 * differs from the recorded one. A partial view still records the full
 * content hash, so write-file on a windowed read is safe. `undefined` means
 * the call may proceed.
 */
export function checkReadState(input: ReadStateGuardInput): ReadStateRefusal | undefined {
  const state = input.state
  if (state === undefined) {
    return {
      code: READ_STATE_ERROR_CODES.fileNotRead,
      message: `read the file with read-file before editing it: ${input.path}`,
    }
  }
  if (input.requireFullView && state.partial) {
    return {
      code: READ_STATE_ERROR_CODES.fileNotRead,
      message: `read the file with read-file before editing it: ${input.path} (the recorded read is a partial view; read the whole file)`,
    }
  }
  if (state.sha256 !== input.currentSha256) {
    return {
      code: READ_STATE_ERROR_CODES.fileStale,
      message: `the file changed on disk since it was read; read it again: ${input.path}`,
    }
  }
  return undefined
}
