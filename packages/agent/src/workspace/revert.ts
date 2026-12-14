import type { Event, FileChange, SessionEventInput } from '@infinia/v2-protocol'

import { fold } from '../session/fold.js'

/**
 * Revert types and log-folding helpers (S-15 R35, card 工作区快照), split out
 * of the service to keep both files small. Pure computation — the service
 * performs the filesystem work through its ports.
 */

/** The `file.changed` payload kind (S-15: `FileChange.status` matches it). */
export type FileChangeKind = Extract<Event, { type: 'file.changed' }>['payload']['kind']

/** One rolled-back file of a revert. */
export interface RevertedFile {
  /** Workspace-relative path. */
  path: string
  /** `restored` = baseline content written back; `deleted` = created file removed. */
  mode: 'restored' | 'deleted'
  /** Session whose log receives the file.changed frame. */
  sessionId: string
}

/**
 * Result of a revert: the touched files plus one `file.changed` frame per
 * file, ready for the caller to append to the named session's log (the store
 * assigns `seq`; the core never publishes).
 */
export interface RevertOutcome {
  files: RevertedFile[]
  frames: SessionEventInput[]
}

/** Per-session view the revert folds out of the log. */
export interface SessionChanges {
  id: string
  /** Latest cumulative change per path (the folded `fileChanges`). */
  changes: Map<string, FileChange>
  /** First `file.changed` kind per path — `added` marks a created file. */
  firstKinds: Map<string, FileChangeKind>
}

/** Fold one session's frames into the revert view. */
export function sessionChangesOf(id: string, frames: readonly Event[]): SessionChanges {
  const state = fold(frames)
  const changes = new Map<string, FileChange>(
    state.fileChanges.map((record) => [
      record.path,
      { path: record.path, status: record.kind, additions: record.additions, deletions: record.deletions },
    ]),
  )
  const firstKinds = new Map<string, FileChangeKind>()
  for (const frame of frames) {
    if (frame.type !== 'file.changed') continue
    if (!firstKinds.has(frame.payload.path)) firstKinds.set(frame.payload.path, frame.payload.kind)
  }
  return { id, changes, firstKinds }
}
