import type { FsPort, SnapshotStore } from '@infinia/v2-protocol'

import { buildUnifiedDiff, splitLines } from './files/internal/diff.js'

/**
 * Workspace snapshot of execute/workspace tools (S-15 R32〔2026-12-03 补〕,
 * specs/tools/builtin.md §run-command). A command writes through the shell,
 * so its effects have no declared targets: before such a tool runs, the whole
 * workspace is walked once (metadata per file, content copies within the
 * caps) and after it settles a second walk is diffed against the first —
 * every created / modified / deleted file becomes one `file.changed` payload
 * that enters the same change list, diff and revert universe a write tool
 * feeds. Traversal goes through `FsPort` only (the core carries no I/O);
 * `.git`, `node_modules` and symlinks are skipped, with per-file, per-scan
 * and depth caps so a large workspace cannot stall a command. A failing
 * pre-scan fails the call before execution (R33, fail-closed: a modified
 * file without a baseline could never be reverted); the post-scan is best
 * effort — by then the command has already run, so its failures only skip
 * frames, never fail the call.
 */

/** Runner error code of a failed pre-scan (S-15 R33). */
export const WORKSPACE_SNAPSHOT_FAILED = 'SNAPSHOT_FAILED'

/** Traversal caps (R32〔2026-12-03 补〕 defaults). */
export const WORKSPACE_SCAN_MAX_FILES = 5000
export const WORKSPACE_SCAN_MAX_DEPTH = 16
/** Content copies: per-file cap, then the per-scan total budget. */
export const WORKSPACE_COPY_FILE_MAX_BYTES = 1_048_576
export const WORKSPACE_COPY_TOTAL_BUDGET_BYTES = 64 * 1_048_576

/** Directories the walk never enters. */
const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules'])

/** Metadata recorded per file (R32: `{path, sizeBytes, mtime}`). */
interface FileMeta {
  sizeBytes: number
  mtimeMs?: number
}

/** The pre-execution state one call compares against. */
export interface WorkspaceScan {
  /** Metadata per seen file. */
  before: Map<string, FileMeta>
  /** Paths with a baseline copy in the store (saved now or earlier). */
  baselined: Set<string>
  /** In-memory pre-execution bytes backing the line diff (cap-bounded). */
  preBytes: Map<string, Uint8Array>
}

/** One settled workspace difference, ready for a `file.changed` frame. */
export interface WorkspaceFileChange {
  path: string
  kind: 'added' | 'modified' | 'removed'
  additions: number
  deletions: number
  /** True when a baseline copy exists for the path (S-15 R34). */
  baseline: boolean
}

export type WorkspaceCaptureOutcome =
  | { ok: true; scan: WorkspaceScan }
  | { ok: false; error: { code: string; message: string } }

interface WalkResult {
  files: Map<string, FileMeta>
  truncated: boolean
}

/**
 * Walk the workspace via `listDir` level by level (the port is lazily loaded
 * per directory), BFS order, skipping `.git` / `node_modules` / symlinks and
 * enforcing the depth and file-count caps. Port failures propagate — the
 * caller decides whether they fail the call or only skip the frames.
 */
async function walkWorkspace(fs: FsPort, workspaceRoot: string): Promise<WalkResult> {
  const files = new Map<string, FileMeta>()
  const pending: Array<{ rel: string; depth: number }> = [{ rel: '.', depth: 0 }]
  let truncated = false
  while (pending.length > 0 && files.size < WORKSPACE_SCAN_MAX_FILES) {
    const level = pending.shift()
    if (level === undefined) break
    for (const entry of await fs.listDir(workspaceRoot, level.rel)) {
      if (entry.kind !== 'file' && entry.kind !== 'directory') continue // symlinks and specials
      const rel = level.rel === '.' ? entry.name : `${level.rel}/${entry.name}`
      if (entry.kind === 'directory') {
        if (SKIPPED_DIRECTORIES.has(entry.name)) continue
        if (level.depth + 1 <= WORKSPACE_SCAN_MAX_DEPTH) pending.push({ rel, depth: level.depth + 1 })
        else truncated = true
        continue
      }
      if (files.size >= WORKSPACE_SCAN_MAX_FILES) {
        truncated = true
        break
      }
      const stat = await fs.stat(workspaceRoot, rel)
      if (stat === null || stat.kind !== 'file') continue // vanished mid-walk
      files.set(rel, {
        sizeBytes: stat.size,
        ...(stat.mtimeMs !== undefined ? { mtimeMs: stat.mtimeMs } : {}),
      })
    }
  }
  if (pending.length > 0) truncated = true
  return { files, truncated }
}

function scanFailed(action: string, error: unknown): WorkspaceCaptureOutcome {
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: {
      code: WORKSPACE_SNAPSHOT_FAILED,
      message: `workspace snapshot failed while ${action}: ${message}`,
    },
  }
}

/** What the runner hands the pre-execution scan (all of it already resolved). */
export interface WorkspaceScanContext {
  fs: FsPort
  snapshots: SnapshotStore
  sessionId: string
  callId: string
  workspaceRoot: string
}

/**
 * The pre-execution scan (R32〔2026-12-03 补〕): one walk, then a content copy
 * per small file through `SnapshotStore.save` — which keeps only the
 * session's earliest baseline per path, exactly like the write-tool hook. The
 * freshly read bytes also stay in memory (same caps as the stored copies) so
 * the post-execution diff is against THIS call's pre-state, not a stale
 * earlier baseline; the store baseline itself is never re-read here.
 */
export async function captureWorkspaceScan(ctx: WorkspaceScanContext): Promise<WorkspaceCaptureOutcome> {
  const { fs, snapshots, sessionId, callId, workspaceRoot } = ctx
  let baselined: Set<string>
  try {
    baselined = new Set((await snapshots.list(sessionId)).map((record) => record.path))
  } catch (error) {
    return scanFailed('listing snapshots', error)
  }
  let before: WalkResult
  try {
    before = await walkWorkspace(fs, workspaceRoot)
  } catch (error) {
    return scanFailed('walking the workspace', error)
  }
  const preBytes = new Map<string, Uint8Array>()
  let budget = WORKSPACE_COPY_TOTAL_BUDGET_BYTES
  for (const [rel, meta] of before.files) {
    if (meta.sizeBytes > WORKSPACE_COPY_FILE_MAX_BYTES || budget <= 0) continue
    let bytes: Uint8Array
    try {
      bytes = (await fs.readBytes(workspaceRoot, rel)).bytes
    } catch (error) {
      return scanFailed(`reading '${rel}'`, error)
    }
    if (bytes.byteLength > WORKSPACE_COPY_FILE_MAX_BYTES) continue // grew mid-scan
    if (!baselined.has(rel)) {
      try {
        await snapshots.save(sessionId, callId, rel, bytes)
      } catch (error) {
        return scanFailed(`saving the baseline of '${rel}'`, error)
      }
      baselined.add(rel)
    }
    budget -= bytes.byteLength
    preBytes.set(rel, bytes)
  }
  return { ok: true, scan: { before: before.files, baselined, preBytes } }
}

const decoder = new TextDecoder()

/**
 * The post-execution comparison (R32〔2026-12-03 补〕). Best effort: a failed
 * post-walk yields no frames rather than a wall of spurious removals; the
 * result is sorted by path so the frame order does not depend on port
 * internals. Copies exist only within this call's caps — beyond them the
 * line counts stay 0 and `baseline` reports whether the store holds a copy.
 */
export async function workspaceChangesAfter(
  scan: WorkspaceScan,
  fs: FsPort,
  workspaceRoot: string,
): Promise<WorkspaceFileChange[]> {
  let after: Map<string, FileMeta>
  try {
    after = (await walkWorkspace(fs, workspaceRoot)).files
  } catch {
    return []
  }
  const changes: WorkspaceFileChange[] = []
  for (const [rel, meta] of scan.before) {
    if (after.has(rel)) continue
    const preBytes = scan.preBytes.get(rel)
    changes.push({
      path: rel,
      kind: 'removed',
      additions: 0,
      deletions: preBytes === undefined ? 0 : splitLines(decoder.decode(preBytes)).length,
      baseline: scan.baselined.has(rel),
    })
  }
  for (const [rel, meta] of after) {
    const pre = scan.before.get(rel)
    if (pre === undefined) {
      changes.push({
        path: rel,
        kind: 'added',
        additions: await lineCountOf(fs, workspaceRoot, rel),
        deletions: 0,
        baseline: false,
      })
      continue
    }
    if (!metadataChanged(pre, meta)) continue
    const preBytes = scan.preBytes.get(rel)
    const current = preBytes === undefined ? null : await readTextOf(fs, workspaceRoot, rel)
    if (preBytes !== undefined && current !== null) {
      const diff = buildUnifiedDiff(rel, rel, splitLines(decoder.decode(preBytes)), splitLines(current))
      if (diff.addedLines === 0 && diff.removedLines === 0) continue // same content rewritten (R32)
      changes.push({
        path: rel,
        kind: 'modified',
        additions: diff.addedLines,
        deletions: diff.removedLines,
        baseline: true,
      })
      continue
    }
    changes.push({
      path: rel,
      kind: 'modified',
      additions: 0,
      deletions: 0,
      baseline: scan.baselined.has(rel),
    })
  }
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** A size or mtime difference makes a file a change candidate (R32). */
function metadataChanged(pre: FileMeta, post: FileMeta): boolean {
  if (pre.sizeBytes !== post.sizeBytes) return true
  if (pre.mtimeMs !== undefined && post.mtimeMs !== undefined) return pre.mtimeMs !== post.mtimeMs
  return false
}

/** Line count of a small text file; binary, oversized or unreadable → 0. */
async function lineCountOf(fs: FsPort, root: string, rel: string): Promise<number> {
  const text = await readTextOf(fs, root, rel)
  return text === null ? 0 : splitLines(text).length
}

/** Text of a file within the copy cap; binary, oversized or failed → null. */
async function readTextOf(fs: FsPort, root: string, rel: string): Promise<string | null> {
  try {
    const read = await fs.readFile(root, rel, { maxBytes: WORKSPACE_COPY_FILE_MAX_BYTES })
    if (read.binary || read.truncated) return null
    return read.content
  } catch {
    return null
  }
}
