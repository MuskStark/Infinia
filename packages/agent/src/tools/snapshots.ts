import type { SnapshotStore } from '@infinia/v2-protocol'

import { captureWorkspaceScan } from './workspace-snapshot.js'
import type { WorkspaceCaptureOutcome } from './workspace-snapshot.js'
import type { Tool, ToolContext } from './types.js'

/**
 * Pre-execution snapshot hook for write-effect tools (S-15 R32/R33, card
 * 工作区快照). Before a write tool runs, each declared target gets an
 * "execution-before" baseline copy — except targets that do not exist yet,
 * which are recorded as creations (no copy). Only the session's earliest copy
 * of a path is kept: later calls see it already baselined and skip the save.
 *
 * Failure is fail-closed (R33): a modified file without a baseline could
 * never be reverted, and a skipped baseline would make revert treat a
 * pre-existing file as a creation and delete it — so any storage failure
 * fails the whole call with `SNAPSHOT_FAILED` before execution. Path errors
 * the tool itself will report (outside the roots, missing root) are skipped
 * here so the tool's own structured error survives.
 */

/** Runner error code for a failed baseline save (S-15 R33). */
export const SNAPSHOT_FAILED = 'SNAPSHOT_FAILED'

/** One target the hook recorded: `created` = the file did not exist before. */
export interface SnapshottedTarget {
  /** Canonical workspace-relative path. */
  path: string
  /** True when the target was absent pre-execution (revert deletes it). */
  created: boolean
}

/** Hook outcome: the recorded targets, or the failing call's tool error. */
export type SnapshotOutcome =
  | { ok: true; targets: SnapshottedTarget[] }
  | { ok: false; error: { code: string; message: string } }

/** The session-scoped context the hook needs (the runner has all of it). */
export interface SnapshotHookContext {
  sessionId: string
  callId: string
  workspaceRoot: string
  /** The sandbox-pruned port set (same one the tool will receive). */
  ports: ToolContext['ports']
}

/** The `code` property of a port error, when it carries one. */
function portCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Errors the tool reports through its own structured result (path escapes, a
 * missing authorized root, a sandbox-pruned port) — the hook skips the target
 * instead of failing the call with SNAPSHOT_FAILED.
 */
const TOOL_REPORTED_CODES = new Set([
  'PATH_OUTSIDE_ROOT',
  'PATH_CYCLE',
  'PATH_INVALID',
  'NOT_FOUND',
  'IS_DIRECTORY',
  'PERMISSION_DENIED',
])

function isToolReported(error: unknown): boolean {
  const code = portCodeOf(error)
  return code !== undefined && TOOL_REPORTED_CODES.has(code)
}

/**
 * Baselines every declared target of `tool` (S-15 R32). Returns the recorded
 * targets in declaration order; empty when the tool declares none or no
 * target resolves (the tool then fails on its own path handling).
 */
export async function snapshotWriteTargets(
  tool: Tool<unknown>,
  input: unknown,
  ctx: SnapshotHookContext,
  snapshots: SnapshotStore,
): Promise<SnapshotOutcome> {
  const rawTargets = tool.targets?.(input) ?? []
  if (rawTargets.length === 0) return { ok: true, targets: [] }

  let baselined: string[]
  try {
    baselined = (await snapshots.list(ctx.sessionId)).map((record) => record.path)
  } catch (error) {
    return snapshotStorageFailed('listing snapshots', error)
  }
  const hasBaseline = new Set(baselined)
  const records: SnapshottedTarget[] = []

  for (const raw of rawTargets) {
    let rel: string
    try {
      rel = await ctx.ports.fs.normalize(ctx.workspaceRoot, raw)
    } catch (error) {
      if (isToolReported(error)) continue
      return snapshotStorageFailed(`resolving '${raw}'`, error)
    }
    let stat
    try {
      stat = await ctx.ports.fs.stat(ctx.workspaceRoot, rel)
    } catch (error) {
      if (isToolReported(error)) continue
      return snapshotStorageFailed(`statting '${rel}'`, error)
    }
    if (stat === null || stat.kind !== 'file') {
      // Created by this call: no copy exists, the absence is the marker.
      records.push({ path: rel, created: true })
      continue
    }
    let bytes: Uint8Array
    try {
      bytes = (await ctx.ports.fs.readBytes(ctx.workspaceRoot, rel)).bytes
    } catch (error) {
      return snapshotStorageFailed(`reading '${rel}'`, error)
    }
    if (!hasBaseline.has(rel)) {
      try {
        await snapshots.save(ctx.sessionId, ctx.callId, rel, bytes)
      } catch (error) {
        return snapshotStorageFailed(`saving the baseline of '${rel}'`, error)
      }
      hasBaseline.add(rel)
    }
    records.push({ path: rel, created: false })
  }
  return { ok: true, targets: records }
}

/** R33 fail-closed mapping: the call fails before execution, never runs. */
function snapshotStorageFailed(action: string, error: unknown): SnapshotOutcome {
  const message = error instanceof Error ? error.message : String(error)
  return {
    ok: false,
    error: { code: SNAPSHOT_FAILED, message: `snapshot failed while ${action}: ${message}` },
  }
}

/**
 * The `file.changed` frame for one completed write target (S-04 R5: turnId is
 * always null). `addedLines`/`removedLines` come from the tool's diff output
 * when it reports them for this single-target call; a write without line
 * change produces no frame (S-15 R32).
 */
export function fileChangedFrameFor(
  target: SnapshottedTarget,
  addedLines: number,
  removedLines: number,
): { path: string; kind: 'added' | 'modified'; additions: number; deletions: number } | null {
  if (addedLines === 0 && removedLines === 0) return null
  return {
    path: target.path,
    kind: target.created ? 'added' : 'modified',
    additions: addedLines,
    deletions: removedLines,
  }
}

/** Numeric `addedLines`/`removedLines` of a write tool's diff-shaped output. */
export function lineCountsOf(output: unknown, targetCount: number): { additions: number; deletions: number } {
  if (targetCount !== 1 || typeof output !== 'object' || output === null) {
    return { additions: 0, deletions: 0 }
  }
  const record = output as { addedLines?: unknown; removedLines?: unknown }
  return {
    additions: typeof record.addedLines === 'number' ? record.addedLines : 0,
    deletions: typeof record.removedLines === 'number' ? record.removedLines : 0,
  }
}

/** Everything the pre-execution baseline decision needs (the runner has it). */
export interface BaselineInput {
  tool: Tool<unknown>
  input: unknown
  /** The call's (dynamic) capability effect. */
  effect: 'read' | 'write' | 'execute' | 'network'
  /** The call's (dynamic) capability scope. */
  scope: 'workspace' | 'outside' | 'system'
  sandbox: string
  sessionId: string
  callId: string
  workspaceRoot: string
  /** The sandbox-pruned port set (the same one the tool will receive). */
  ports: ToolContext['ports']
  snapshots: SnapshotStore | undefined
}

/** What the runner carries into the post-execution change frames. */
export interface BaselineState {
  snapshotted: SnapshottedTarget[] | undefined
  scanned: WorkspaceCaptureOutcome | undefined
}

export type BaselineOutcome = { ok: true; state: BaselineState } | { ok: false; error: { code: string; message: string } }

/**
 * The runner's pre-execution baseline step (S-15 R32 + 〔2026-12-03 补〕,
 * extracted from runner.ts for the 500-line rule): write-effect calls
 * baseline their declared targets; execute+workspace commands take a light
 * whole-workspace scan (skipped under read-only or without a root). Either
 * failing storage fails the call before execution (fail-closed, R33).
 */
export async function baselineBeforeExecution(input: BaselineInput): Promise<BaselineOutcome> {
  if (input.snapshots === undefined) return { ok: true, state: { snapshotted: undefined, scanned: undefined } }
  let snapshotted: SnapshottedTarget[] | undefined
  if (input.effect === 'write' && typeof input.tool.targets === 'function') {
    const hooked = await snapshotWriteTargets(
      input.tool,
      input.input,
      { sessionId: input.sessionId, callId: input.callId, workspaceRoot: input.workspaceRoot, ports: input.ports },
      input.snapshots,
    )
    if (!hooked.ok) return hooked
    snapshotted = hooked.targets
  }
  const scanned =
    input.effect === 'execute' && input.scope === 'workspace' && input.sandbox !== 'read-only' && input.workspaceRoot !== ''
      ? await captureWorkspaceScan({ fs: input.ports.fs, snapshots: input.snapshots, sessionId: input.sessionId, callId: input.callId, workspaceRoot: input.workspaceRoot })
      : undefined
  if (scanned !== undefined && !scanned.ok) return scanned
  return { ok: true, state: { snapshotted, scanned } }
}
