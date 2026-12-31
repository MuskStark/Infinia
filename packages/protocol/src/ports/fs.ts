/**
 * Filesystem port (plan §2.1 adapters/src/fs). Every method takes the
 * authorized `root` explicitly so one implementation can serve several
 * workspaces. Ports carry no I/O; adapters provide it.
 *
 * Path contract (all methods): `path` is relative to `root`. Implementations
 * must reject out-of-root paths — any `..` that escapes `root`, and any
 * absolute path or symbolic link that resolves outside `root`. Rejection is a
 * thrown `Error` whose `code` property is `'PATH_OUTSIDE_ROOT'`; symbolic-link
 * cycles are rejected with code `'PATH_CYCLE'`; missing paths with
 * `'NOT_FOUND'`.
 */

export const FsNodeKinds = ['file', 'directory', 'symlink', 'other'] as const
export type FsNodeKind = (typeof FsNodeKinds)[number]

/** One entry of `listDir`; `size` is present for files, in bytes. */
export interface FsEntry {
  name: string
  kind: FsNodeKind
  size?: number
}

/** `stat` result; `size` is 0 for directories, byte size for files. */
export interface FileStat {
  kind: FsNodeKind
  size: number
  /**
   * Last modification time in milliseconds since the Unix epoch, when the
   * implementation can provide it (the workspace snapshot of R32〔2026-12-03
   * 补〕 compares it to spare the content reads). Optional: fakes and other
   * ports may omit it.
   */
  mtimeMs?: number
}

export interface FsReadOptions {
  /** Cap on returned bytes; when the file is larger, `truncated` is true. */
  maxBytes?: number
}

/**
 * Text read result. Binary detection is up to the implementation (e.g. a NUL
 * byte in the first chunk); when `binary` is true, `content` is `''` and only
 * `size` is meaningful. `truncated` is the truncation marker required by R1.9.
 */
export interface FileReadResult {
  content: string
  binary: boolean
  truncated: boolean
  /** Total file size in bytes, regardless of truncation. */
  size: number
}

export interface FsWriteResult {
  bytesWritten: number
}

/**
 * Raw byte read result (plan §9.4 todo 1): the un-decoded bytes behind the
 * image branch of the read-file tool. `truncated` mirrors the text read's
 * marker; `size` is the total file size in bytes regardless of truncation.
 */
export interface FileBytesReadResult {
  bytes: Uint8Array
  truncated: boolean
  size: number
}

export interface FsPort {
  /**
   * Read a file as UTF-8 text with binary detection and the `maxBytes`
   * truncation marker. Missing files reject with `'NOT_FOUND'`.
   */
  readFile(root: string, path: string, options?: FsReadOptions): Promise<FileReadResult>

  /**
   * Read a file as raw bytes with the `maxBytes` truncation marker — the
   * primitive for carrying binary content (images) without a UTF-8 detour.
   * Missing files reject with `'NOT_FOUND'`.
   */
  readBytes(root: string, path: string, options?: FsReadOptions): Promise<FileBytesReadResult>

  /** Write UTF-8 text, creating parent directories as needed. */
  writeFile(root: string, path: string, content: string): Promise<FsWriteResult>

  /**
   * Write raw bytes with the `writeFile` path contract (excel S-02 R27,
   * 〔2026-12-10 补〕): parent directories are created as needed and
   * out-of-root paths reject per the common path contract above. This is the
   * primitive for binary tool output (e.g. the Excel engine's `.xlsx`
   * writes).
   */
  writeBytes(root: string, path: string, bytes: Uint8Array): Promise<FsWriteResult>

  /** List direct children of a directory, sorted by name. */
  listDir(root: string, path: string): Promise<FsEntry[]>

  /**
   * Stat a path, following symbolic links. Resolves `null` when the path does
   * not exist (this is not an error).
   */
  stat(root: string, path: string): Promise<FileStat | null>

  /**
   * Normalize a path: resolve `.`, `..` and symbolic links into a canonical
   * path relative to `root` (`'.'` for the root itself). Throws on any
   * out-of-root resolution, so callers can normalize-then-use (R1.9).
   */
  normalize(root: string, path: string): Promise<string>

  /**
   * Atomically move `from` to `to` within the same `root` (rename(2)
   * semantics): readers of either path never observe an intermediate state,
   * and an existing `to` is replaced wholesale. This is the primitive for the
   * write-temp-then-replace persistence pattern (e.g. the atomic rule-file
   * write of S-03 R12). Both paths follow the common path contract above:
   * implementations must reject an out-of-root `from` or `to` with
   * `'PATH_OUTSIDE_ROOT'`, and a missing `from` with `'NOT_FOUND'`.
   */
  rename(root: string, from: string, to: string): Promise<void>

  /**
   * Publish `from` at `to` with an exclusive create — link(2) semantics: the
   * hard link is created only when `to` does not exist yet; an existing `to`
   * (any kind, a symbolic link included) is never traversed or replaced and
   * rejects with `'ALREADY_EXISTS'`. This is the primitive for the
   * write-temp-then-publish pattern whose concurrent writers must not
   * overwrite one another (specs/qrsync R7〔2026-12-29 补 · 安全审查〕,
   * where a `rename` publish let the later commit replace the earlier
   * received file). Both paths follow the common path contract above; a
   * missing endpoint rejects with `'NOT_FOUND'`. The new name shares the
   * content of `from`, which stays in place until removed.
   */
  link(root: string, from: string, to: string): Promise<void>

  /**
   * Delete a file or a whole directory tree within `root` (S-15 R35: the
   * revert of a tool-created file removes it). A missing path rejects with
   * `'NOT_FOUND'`; deleting the root itself rejects with `'IS_DIRECTORY'`;
   * out-of-root paths follow the common path contract. Sandbox pruning may
   * weld this shut under `read-only` (plan §3.5).
   */
  remove(root: string, path: string): Promise<void>
}

/**
 * One saved baseline copy, as returned by {@link SnapshotStore.list} in
 * ascending `savedAt` order — the first record for a path is the session's
 * earliest baseline (S-15 R32).
 */
export interface SnapshotRecord {
  /** The tool call whose pre-execution copy this is. */
  callId: string
  /** Workspace-relative path the copy was taken for. */
  path: string
  /** Copy size in bytes. */
  sizeBytes: number
  /** Save time, ISO-8601 UTC; defines "earliest baseline". */
  savedAt: string
}

/**
 * Snapshot port (S-15 R32–R35, card 工作区快照): stores the pre-execution
 * copies that back the workspace change list, diff and revert. Layout is up
 * to the implementation (the filesystem adapter keeps
 * `<snapshotRoot>/<sessionId>/<callId>/<relativePath>`); the contract is:
 *
 * - `save` keeps the earliest copy per `(sessionId, path)`: the workspace
 *   hook only calls it when no baseline exists yet, but implementations must
 *   not let a later save shadow an earlier one in `load`.
 * - `load` returns the earliest saved copy for the path (`null` when the
 *   session has none — the file was created, not modified).
 * - `clear` drops the whole session's snapshots, or only one path's
 *   baselines when `relativePath` is given (a path-scoped revert keeps the
 *   other baselines revertible).
 */
export interface SnapshotStore {
  save(sessionId: string, callId: string, relativePath: string, bytes: Uint8Array): Promise<void>
  load(sessionId: string, relativePath: string): Promise<Uint8Array | null>
  list(sessionId: string): Promise<SnapshotRecord[]>
  clear(sessionId: string, relativePath?: string): Promise<void>
}
