/**
 * Artifact port (specs/tools/SPEC.md R22〔2026-12-04 补〕; design direction
 * from ZCode v2 `tool/README.md` L3 resultBudget/artifact — written fresh):
 * persists over-budget tool output so the model can recover it by path
 * instead of losing the middle of a big result to trimming. Ports carry no
 * I/O; adapters provide the filesystem implementation at the composition
 * root. The agent core only depends on this interface — never on `node:fs`.
 */

/** Input of a single artifact save, attributed to one tool call. */
export interface ArtifactSaveInput {
  /** Owning session id (one directory per session). */
  sessionId: string
  /** Owning turn id. */
  turnId: string
  /** The tool call whose output is saved (one file per call). */
  toolCallId: string
  /**
   * Content label of the artifact (the runner passes the tool name).
   * Implementations sanitize it to a filesystem-safe file-name fragment.
   */
  name: string
  /** The full bytes or UTF-8 text to persist, verbatim. */
  bytes: Uint8Array | string
}

/** One persisted artifact, as returned by {@link ArtifactPort.save}. */
export interface ArtifactSaveResult {
  /** Opaque id, usable with {@link ArtifactPort.load}. */
  id: string
  /** Path relative to the host data directory; readable via run-command / read-file. */
  path: string
  /** Persisted size in bytes. */
  sizeBytes: number
}

/**
 * Failure code of {@link ArtifactPort.save}: any write failure (unwritable
 * directory, unsafe ids, I/O error) rejects with an `Error` whose `code` is
 * this. The tool runner treats every save failure the same — it falls back
 * to trimming and never fails the tool because of the artifact layer.
 */
export const ARTIFACT_WRITE_FAILED = 'ARTIFACT_WRITE_FAILED'

export interface ArtifactPort {
  /**
   * Persist the given bytes/text durably and return the reference the model
   * sees. Implementations must sanitize the ids/name against path traversal
   * and write atomically (temp file + rename).
   */
  save(input: ArtifactSaveInput): Promise<ArtifactSaveResult>

  /**
   * Read a previously saved artifact back by id; `null` when the id is
   * unknown or the bytes were removed. Optional: hosts may omit it (the
   * model reads through run-command / read-file by path instead).
   */
  load?(id: string): Promise<Uint8Array | null>
}
