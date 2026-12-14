import type {
  Clock,
  Diff,
  FileChange,
  FsPort,
  ListEnvelope,
  SessionEventInput,
  SnapshotRecord,
  SnapshotStore,
  StorePort,
  TreeNode,
  Workspace,
  WorkspaceFile,
} from '@infinia/v2-protocol'

import { IMAGE_MEDIA_TYPES } from '../tools/files/read-file/index.js'
import { buildUnifiedDiff, splitLines } from '../tools/files/internal/diff.js'
import { WorkspaceError } from './errors.js'
import type { FileChangeKind, RevertedFile, RevertOutcome, SessionChanges } from './revert.js'
import { sessionChangesOf } from './revert.js'
import type { SessionState } from '../session/state.js'

/**
 * App-level workspace service (S-15 R16–R18, card 核心补全 item 4; snapshot
 * policy R32–R35, card 工作区快照): the one bound root directory behind
 * `GET/PUT /api/v1/workspace`, its lazy tree, file preview, the per-session
 * change list, the real baseline diff and the snapshot-backed revert. All
 * filesystem access goes through the injected `FsPort`; session logs and
 * snapshots are reached via `StorePort` and `SnapshotStore`; no I/O of its
 * own. Revert types live in `./revert.js`.
 */

/** The service's binding record (key-value half of the store). */
const ROOT_KEY = 'workspace/rootPath'

/** R5 defaults: `limit` 50, clamped into 1–200. */
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

/** Inline text budget of the file preview; larger text is cut (truncated). */
const TEXT_MAX_BYTES = 512 * 1024
/** Inline image budget; a larger image stays `too-large` (no base64 body). */
const IMAGE_INLINE_MAX_BYTES = 5_242_880

/** Diff text budget; a longer diff is cut and `truncated` (S-15 R34). */
const DIFF_MAX_CHARS = 262_144

/** UTF-8 decode of snapshot bytes (write tools only ever store text). */
function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

/** Pagination parameters after route-side parsing (S-15 R5). */
export interface PageQuery {
  cursor?: string
  limit?: number
}

/** Tree listing adds the optional sub-directory filter (R16). */
export interface TreeQuery extends PageQuery {
  path?: string
}

/** Options of the workspace service constructor. */
export interface WorkspaceServiceOptions {
  /** The only filesystem seam (tree, preview, diff, bind check). */
  fs: FsPort
  /** Persists the binding; its log half supplies the change list and revert universe. */
  store: StorePort
  /** Timestamps the `file.changed` frames the revert produces. */
  clock: Clock
  /**
   * Snapshot store (S-15 R32–R35, card 工作区快照): backs `baseline` in the
   * change list, the real diff and the revert. Absent → the degraded
   * pre-snapshot behaviour: `changes` without `baseline`, diff against an
   * empty baseline, revert refusing with `UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT`.
   */
  snapshots?: SnapshotStore | undefined
  /** Fixed binding override (tests / external binding management). */
  root?: string | null | undefined
}

/** Cursor pagination over a fully ordered list (S-15 R5; opaque cursor). */
function paginate<T>(items: readonly T[], query: PageQuery, keyOf: (item: T) => string): ListEnvelope<T> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? DEFAULT_LIMIT)))
  let start = 0
  if (query.cursor !== undefined) {
    const index = items.findIndex((item) => keyOf(item) === query.cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + limit)
  const last = page[page.length - 1]
  const more = start + limit < items.length
  return { items: [...page], nextCursor: more && last !== undefined ? keyOf(last) : null }
}

/** `name` is the root directory's basename (S-15 Workspace.name). */
function nameOf(rootPath: string): string {
  const trimmed = rootPath.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return trimmed.slice(cut + 1)
}

function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.')
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (dot <= slash) return ''
  return path.slice(dot + 1).toLowerCase()
}

/** The `code` property of a port error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

export class WorkspaceService {
  private readonly fs: FsPort
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly snapshots: SnapshotStore | undefined
  private readonly overrideRoot: string | null | undefined
  /** Cache of the persisted binding; `null` once read as unbound. */
  private cachedRoot: string | null | undefined

  constructor(options: WorkspaceServiceOptions) {
    this.fs = options.fs
    this.store = options.store
    this.clock = options.clock
    this.snapshots = options.snapshots
    this.overrideRoot = options.root
    this.cachedRoot = options.root
  }

  /** `GET /api/v1/workspace`: the binding (or the unbound nulls). */
  async get(): Promise<Workspace> {
    const root = await this.currentRoot()
    return root === null ? { rootPath: null, name: null } : { rootPath: root, name: nameOf(root) }
  }

  /**
   * `PUT /api/v1/workspace` (R17/E18): the target must exist and be a
   * directory; on failure the previous binding stays (nothing is persisted).
   * Rebinding never affects existing sessions (R17).
   */
  async bind(rootPath: string): Promise<Workspace> {
    let stat
    try {
      stat = await this.fs.stat(rootPath, '.')
    } catch (error) {
      if (portCodeOf(error) === 'NOT_FOUND') {
        throw new WorkspaceError('UNPROCESSABLE_WORKSPACE_ROOT', `no such directory: ${rootPath}`)
      }
      throw error
    }
    if (stat === null || stat.kind !== 'directory') {
      throw new WorkspaceError('UNPROCESSABLE_WORKSPACE_ROOT', `not a directory: ${rootPath}`)
    }
    await this.store.set(ROOT_KEY, rootPath)
    this.cachedRoot = rootPath
    return { rootPath, name: nameOf(rootPath) }
  }

  /**
   * `GET /workspace/tree` (R16): one lazily loaded directory level as
   * `TreeNode`s, cursor-paginated; dirs carry `childCount`, files `sizeBytes`.
   * specs/projects R10 (card P2): `rootOverride` names the session's project
   * directory for the `?sessionId=` routes; absent → the host binding.
   */
  async tree(query: TreeQuery, rootOverride?: string): Promise<ListEnvelope<TreeNode>> {
    const root = await this.rootFor(rootOverride)
    const rel = await this.resolve(root, query.path ?? '.')
    // The listing target must exist and be a directory (R16: a missing
    // target is FILE_NOT_FOUND; some ports answer an absent dir with `[]`).
    const stat = await this.fs.stat(root, rel)
    if (stat === null || stat.kind !== 'directory') {
      throw new WorkspaceError('FILE_NOT_FOUND', `no such directory: ${query.path ?? '.'}`)
    }
    const entries = await this.fs.listDir(root, rel)
    const nodes: TreeNode[] = []
    for (const entry of entries) {
      const path = rel === '.' ? entry.name : `${rel}/${entry.name}`
      if (entry.kind === 'directory') {
        const children = await this.fs.listDir(root, path)
        nodes.push({ name: entry.name, path, kind: 'dir', childCount: children.length })
      } else if (entry.kind === 'file') {
        nodes.push({ name: entry.name, path, kind: 'file', ...(entry.size !== undefined ? { sizeBytes: entry.size } : {}) })
      } else {
        // Symlinks and specials are listed without size/child facts.
        nodes.push({ name: entry.name, path, kind: 'file' })
      }
    }
    return paginate(nodes, query, (node) => node.path)
  }

  /**
   * `GET /workspace/file` (R16, S-15 WorkspaceFile): text comes back with
   * `content` (cut at the inline budget, `truncated` marking the cut), images
   * within the inline budget as `contentBase64`, and everything else as
   * `kind: 'binary'` or `kind: 'too-large'`. specs/projects R10 (card P2):
   * `rootOverride` names the session's project directory; absent → host.
   */
  async file(path: string, rootOverride?: string): Promise<WorkspaceFile> {
    const root = await this.rootFor(rootOverride)
    const rel = await this.resolve(root, path)
    const stat = await this.fs.stat(root, rel)
    if (stat === null || stat.kind !== 'file') {
      throw new WorkspaceError('FILE_NOT_FOUND', `no such file: ${path}`)
    }
    const sizeBytes = stat.size
    const read = await this.fs.readFile(root, rel, { maxBytes: TEXT_MAX_BYTES })
    if (!read.binary) {
      return {
        path,
        kind: 'text',
        content: read.content,
        sizeBytes,
        truncated: read.truncated,
      }
    }
    const mediaType = IMAGE_MEDIA_TYPES[extensionOf(path)]
    if (mediaType === undefined) {
      return { path, kind: 'binary', sizeBytes, truncated: false }
    }
    if (sizeBytes > IMAGE_INLINE_MAX_BYTES) {
      return { path, kind: 'too-large', mediaType, sizeBytes, truncated: false }
    }
    const bytes = await this.fs.readBytes(root, rel, { maxBytes: IMAGE_INLINE_MAX_BYTES })
    if (bytes.truncated) {
      return { path, kind: 'too-large', mediaType, sizeBytes, truncated: false }
    }
    const contentBase64 = Buffer.from(bytes.bytes).toString('base64')
    return { path, kind: 'image', mediaType, contentBase64, sizeBytes, truncated: false }
  }

  /**
   * `GET /workspace/changes` (S-15 FileChange, R34): the folded `fileChanges`
   * of the given session state — `status` is the event `kind`, the line
   * counts are the accumulated per-path totals — plus `baseline` from the
   * snapshot store when one is wired (true = baseline copy exists, false =
   * the file was created by the session, R32). specs/projects R10 (card P2):
   * `rootOverride` names the session's project directory; absent → host.
   */
  async changes(state: SessionState, query: PageQuery = {}, rootOverride?: string): Promise<ListEnvelope<FileChange>> {
    await this.rootFor(rootOverride)
    const baselines = await this.baselinePaths(state.id)
    const items: FileChange[] = state.fileChanges.map((record) => ({
      path: record.path,
      status: record.kind,
      additions: record.additions,
      deletions: record.deletions,
      ...(baselines === null ? {} : { baseline: baselines.has(record.path) }),
    }))
    return paginate(items, query, (change) => change.path)
  }

  /**
   * `GET /workspace/diff` (S-15 Diff, R34): the unified diff between the
   * session's baseline copy of the file (an empty file for a created one,
   * i.e. no baseline) and its current content — a real line diff that stays
   * pinned to the earliest baseline across repeated edits (R32). Text longer
   * than the budget is cut and `truncated` (R34). specs/projects R10 (card
   * P2): `rootOverride` names the session's project directory; absent → host.
   */
  async diff(state: SessionState, path: string, rootOverride?: string): Promise<Diff> {
    const root = await this.rootFor(rootOverride)
    const rel = await this.resolve(root, path)
    if (!state.fileChanges.some((record) => record.path === rel)) {
      throw new WorkspaceError('FILE_NOT_FOUND', `no tracked change for: ${path}`)
    }
    const stat = await this.fs.stat(root, rel)
    if (stat === null || stat.kind !== 'file') {
      throw new WorkspaceError('FILE_NOT_FOUND', `no such file: ${path}`)
    }
    const baselineBytes =
      this.snapshots === undefined ? null : await this.snapshots.load(state.id, rel)
    const current = await this.fs.readFile(root, rel)
    const oldLines = baselineBytes === null ? [] : splitLines(decodeUtf8(baselineBytes))
    const newLines = current.binary ? [] : splitLines(current.content)
    const diff = buildUnifiedDiff(
      baselineBytes === null ? '/dev/null' : `a/${path}`,
      path,
      oldLines,
      newLines,
    )
    const truncated = diff.text.length > DIFF_MAX_CHARS
    return { path, diff: truncated ? diff.text.slice(0, DIFF_MAX_CHARS) : diff.text, truncated }
  }

  /**
   * `POST /workspace/revert` (R18/R35, card 工作区快照): the universe is the
   * change list across sessions (the HTTP resource merges them). Files with
   * a baseline are restored to their earliest baseline copy; files the
   * session created (first `file.changed` kind `added`, no baseline) are
   * deleted. Every rolled-back file yields one `file.changed` frame —
   * returned, never published: the core only produces frames, the caller
   * appends them to the named session's log (R1.5/R1.6 pipeline) so the fold
   * and the live stream stay the single source of truth. A path-scoped revert
   * clears just that path's baselines; a full revert clears every snapshot.
   * Nothing actionable → `UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT`.
   * specs/projects R10 (card P2): `rootOverride` names the session's project
   * directory so the rollback happens there; absent → host binding.
   */
  async revert(path?: string, rootOverride?: string): Promise<RevertOutcome> {
    const root = await this.rootFor(rootOverride)
    const snapshots = this.snapshots
    if (snapshots === undefined) {
      throw new WorkspaceError(
        'UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT',
        'revert requires file snapshots, which this build does not keep',
      )
    }
    const sessionIds = await this.store.listSessions()
    const sessions: SessionChanges[] = []
    for (const id of sessionIds) {
      const frames = await this.store.read(id)
      if (frames.length === 0) continue
      sessions.push(sessionChangesOf(id, frames))
    }

    // Affected paths: the merged change list, or the one requested path (R18).
    const tracked = new Set<string>()
    for (const session of sessions) {
      for (const pathKey of session.changes.keys()) tracked.add(pathKey)
    }
    let affected: string[]
    let scopeRel: string | undefined
    if (path !== undefined) {
      const rel = await this.resolve(root, path)
      if (!tracked.has(rel)) {
        throw new WorkspaceError('FILE_NOT_FOUND', `no tracked change for: ${path}`)
      }
      affected = [rel]
      scopeRel = rel
    } else {
      affected = [...tracked].sort()
    }

    // Earliest baseline per path across all sessions (R32: savedAt order).
    const baselines = new Map<string, { sessionId: string; record: SnapshotRecord }>()
    for (const id of sessionIds) {
      for (const record of await snapshots.list(id)) {
        const prior = baselines.get(record.path)
        if (prior === undefined || record.savedAt < prior.record.savedAt) {
          baselines.set(record.path, { sessionId: id, record })
        }
      }
    }

    const decoder = new TextDecoder()
    const files: RevertedFile[] = []
    const frames: SessionEventInput[] = []
    for (const rel of affected) {
      const baseline = baselines.get(rel)
      if (baseline !== undefined) {
        const bytes = await snapshots.load(baseline.sessionId, rel)
        if (bytes === null) continue
        const current = await this.fs.readFile(root, rel)
        const inverse = buildUnifiedDiff(
          rel,
          rel,
          current.binary ? [] : splitLines(current.content),
          splitLines(decoder.decode(bytes)),
        )
        await this.fs.writeFile(root, rel, decoder.decode(bytes))
        files.push({ path: rel, mode: 'restored', sessionId: baseline.sessionId })
        frames.push(
          this.fileChanged(baseline.sessionId, rel, 'modified', inverse.addedLines, inverse.removedLines),
        )
        continue
      }
      // No baseline: revertable only if the session created the file (R35).
      const owner = sessions.find((session) => session.firstKinds.get(rel) === 'added')
      if (owner === undefined) continue
      const stat = await this.fs.stat(root, rel)
      if (stat !== null) {
        const current = await this.fs.readFile(root, rel)
        const deletedLines = current.binary ? 0 : splitLines(current.content).length
        await this.fs.remove(root, rel)
        frames.push(this.fileChanged(owner.id, rel, 'removed', 0, deletedLines))
      }
      files.push({ path: rel, mode: 'deleted', sessionId: owner.id })
    }
    if (files.length === 0) {
      throw new WorkspaceError(
        'UNPROCESSABLE_WORKSPACE_NO_SNAPSHOT',
        'no snapshots to revert (nothing changed by tools, or already reverted)',
      )
    }

    // R35: a full revert clears every session's snapshots; a path-scoped one
    // keeps the other baselines revertible.
    for (const id of sessionIds) {
      if (scopeRel === undefined) await snapshots.clear(id)
      else await snapshots.clear(id, scopeRel)
    }
    return { files, frames }
  }

  // --- internals -------------------------------------------------------------

  /** Paths with a baseline copy in the session, or `null` without a store. */
  private async baselinePaths(sessionId: string): Promise<Set<string> | null> {
    if (this.snapshots === undefined) return null
    const records = await this.snapshots.list(sessionId)
    return new Set(records.map((record) => record.path))
  }

  /** The revert's `file.changed` frame (S-04 R5: `turnId` stays `null`). */
  private fileChanged(
    sessionId: string,
    path: string,
    kind: FileChangeKind,
    additions: number,
    deletions: number,
  ): SessionEventInput {
    return {
      ts: new Date(this.clock.now()).toISOString(),
      sessionId,
      turnId: null,
      type: 'file.changed',
      payload: { path, kind, additions, deletions },
    }
  }

  /** The effective binding: the override, else the persisted one. */
  private async currentRoot(): Promise<string | null> {
    if (this.overrideRoot !== undefined) return this.overrideRoot
    if (this.cachedRoot !== undefined) return this.cachedRoot
    const stored = await this.store.get(ROOT_KEY)
    const root = typeof stored === 'string' ? stored : null
    this.cachedRoot = root
    return root
  }

  /** R17: every tree/file/changes/diff/revert call on an unbound workspace. */
  private async requireBound(): Promise<string> {
    const root = await this.currentRoot()
    if (root === null) {
      throw new WorkspaceError('UNPROCESSABLE_WORKSPACE_UNBOUND', 'no workspace root is bound')
    }
    return root
  }

  /**
   * The root a read/rollback operation uses (specs/projects R10, card P2):
   * the session's project directory when the route hands one over, else the
   * host-level binding (the R16/R18 behaviour, unchanged).
   */
  private async rootFor(rootOverride: string | undefined): Promise<string> {
    if (rootOverride !== undefined) return rootOverride
    return this.requireBound()
  }

  /**
   * R16 path validation: absolute paths and `..` segments are refused before
   * normalization; anything that still resolves outside the root (symlink
   * escapes) becomes FORBIDDEN_PATH as well.
   */
  private async resolve(root: string, rawPath: string): Promise<string> {
    if (rawPath === '' || rawPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rawPath)) {
      throw new WorkspaceError('FORBIDDEN_PATH', `path must be root-relative: ${rawPath}`)
    }
    if (rawPath.split(/[\\/]/).includes('..')) {
      throw new WorkspaceError('FORBIDDEN_PATH', `path must not contain '..': ${rawPath}`)
    }
    try {
      return await this.fs.normalize(root, rawPath)
    } catch (error) {
      const code = portCodeOf(error)
      if (code === 'PATH_OUTSIDE_ROOT' || code === 'PATH_CYCLE') {
        throw new WorkspaceError('FORBIDDEN_PATH', `path escapes the workspace root: ${rawPath}`)
      }
      throw error
    }
  }
}
