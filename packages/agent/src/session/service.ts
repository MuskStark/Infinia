import type { Clock, Event, SessionEventInput, StorePort } from '@infinia/v2-protocol'

import { SessionError } from './errors.js'
import { fold, foldEvent } from './fold.js'
import type { SessionState } from './state.js'

export interface SessionLogServiceOptions {
  /** The log store (S-04: 落盘经 `StorePort`; no I/O in the core). */
  store: StorePort
  /** Source of `ts` for the frames this service originates (R10/R12/R13). */
  clock: Clock
  /** New session ids for `fork`; defaults to a random `s_` id. */
  generateId?: () => string
}

/**
 * Session log service (S-04 接口表): append, load (fold + R10 dangling
 * closure), replay, fork, rewind, clear and remove — all on top of an
 * injected `StorePort`, no I/O here. Errors are `SessionError` with codes
 * `SESSION_LOG_CORRUPT`, `INVALID_SEQ` and `SESSION_NOT_FOUND`.
 */
export class SessionLogService {
  private readonly store: StorePort
  private readonly clock: Clock
  private readonly generateId: () => string
  /** Sessions whose log failed R7 validation; later operations stay refused. */
  private readonly corrupt = new Set<string>()
  /** Sessions removed this process (R21: later operations are 404). */
  private readonly removed = new Set<string>()

  constructor(options: SessionLogServiceOptions) {
    this.store = options.store
    this.clock = options.clock
    this.generateId = options.generateId ?? defaultGenerateId
  }

  /** Append one frame; the store assigns the monotonic `seq` (R3/R4). */
  async append(sessionId: string, event: SessionEventInput): Promise<number> {
    this.assertUsable(sessionId)
    return this.store.append(sessionId, event)
  }

  /**
   * Read the log, fold it and close dangling turns / pending approvals
   * (R10) so the session can start a turn right away. An empty log means
   * the session does not exist (or was deleted, R21).
   */
  async load(sessionId: string): Promise<SessionState> {
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    const state = this.foldChecked(sessionId, frames)
    await this.closeDangling(sessionId, state)
    return state
  }

  /** Frames with `seq > afterSeq` in ascending order (R17). */
  async replay(sessionId: string, afterSeq: number): Promise<Event[]> {
    if (!Number.isInteger(afterSeq) || afterSeq < 0) {
      throw new SessionError('INVALID_SEQ', 'seq out of range')
    }
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    return frames.filter((frame) => frame.seq > afterSeq)
  }

  /**
   * Copy the prefix 1..seq into a new session (R11): each frame gets the new
   * id — in the envelope and in `payload.sessionId` (E4) — while `ts` and the
   * rest of the payload are kept; appends renumber `seq` to 1..seq. The
   * source log is never written (E4). Afterwards the new session's dangling
   * state is closed (R10) so it can start a turn immediately (R19).
   */
  async fork(sessionId: string, seq: number): Promise<SessionState> {
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    const source = this.foldChecked(sessionId, frames)
    if (!Number.isInteger(seq) || seq < 1 || seq > source.lastSeq) {
      throw new SessionError('INVALID_SEQ', 'seq out of range')
    }
    const newId = this.generateId()
    for (const frame of frames) {
      if (frame.seq > seq) break
      await this.store.append(newId, rewriteForFork(frame, newId))
    }
    return this.load(newId)
  }

  /**
   * Truncate to the prefix 1..seq (R12). The seq counter does not rewind
   * (R4): closures and the `rewoundToSeq` marker continue from the
   * pre-truncation maximum (E7). Closures are written before the marker so
   * the closure lands on the first post-truncation seq (E8).
   */
  async rewind(sessionId: string, seq: number): Promise<SessionState> {
    return this.rewindTo(sessionId, seq, () => ({ rewoundToSeq: seq }))
  }

  /** `rewind(1)` plus a `clearedAt` marker (R13/R14). */
  async clear(sessionId: string): Promise<SessionState> {
    return this.clearMarked(sessionId)
  }

  /**
   * Append `session.deleted`, then drop the log and the seq counter (R21).
   * Every later operation on the id raises `SESSION_NOT_FOUND`.
   */
  async remove(sessionId: string): Promise<void> {
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    await this.store.append(sessionId, {
      ts: this.timestamp(),
      sessionId,
      turnId: null,
      type: 'session.deleted',
      payload: { sessionId },
    })
    await this.store.deleteSession(sessionId)
    this.removed.add(sessionId)
  }

  // --- internals ---------------------------------------------------------------

  /** Shared body of rewind: validate, truncate, close dangling, mark. */
  private async rewindTo(
    sessionId: string,
    seq: number,
    markerPatch: (ts: string) => Record<string, unknown>,
  ): Promise<SessionState> {
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    const before = this.foldChecked(sessionId, frames)
    if (!Number.isInteger(seq) || seq < 1 || seq > before.lastSeq) {
      throw new SessionError('INVALID_SEQ', 'seq out of range')
    }
    await this.store.truncate(sessionId, seq)
    const state = fold(frames.filter((frame) => frame.seq <= seq))
    await this.closeDangling(sessionId, state)
    const ts = this.timestamp()
    const patch = markerPatch(ts)
    const markerSeq = await this.store.append(sessionId, {
      ts,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch },
    })
    foldEvent(state, {
      seq: markerSeq,
      ts,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch },
    })
    return state
  }

  /**
   * Clear body (R13): the `clearedAt` marker folds onto the pre-truncation
   * state so the cumulative usage and the session fields survive (E10), and
   * the derived views reset. The truncated log holds only the created frame,
   * so no dangling closure can arise.
   */
  private async clearMarked(sessionId: string): Promise<SessionState> {
    this.assertUsable(sessionId)
    const frames = await this.readChecked(sessionId)
    if (frames.length === 0) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
    const state = this.foldChecked(sessionId, frames)
    await this.store.truncate(sessionId, 1)
    const ts = this.timestamp()
    const patch = { clearedAt: ts }
    const markerSeq = await this.store.append(sessionId, {
      ts,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch },
    })
    return foldEvent(state, {
      seq: markerSeq,
      ts,
      sessionId,
      turnId: null,
      type: 'session.updated',
      payload: { sessionId, patch },
    })
  }

  /**
   * R10 closure, reconciled with E3: an approval whose turn is itself
   * dangling dies with that turn (`deny`/`cancel`); a standalone pending
   * approval (E3: load right after `approval.requested`) stays open so the
   * negotiation can resume. `approval.resolved` frames are written before
   * the `turn.cancelled` frames so the folded status ends at `idle`
   * (resolved clears `awaiting-approval`, then the cancellation idles the
   * turn — E4/E8 require `idle` after closure).
   */
  private async closeDangling(sessionId: string, state: SessionState): Promise<void> {
    const open = new Set(state.openTurnIds)
    const pending = state.approvals.filter(
      (record) => record.decision === null && record.turnId !== null && open.has(record.turnId),
    )
    if (state.openTurnIds.length === 0 && pending.length === 0) return
    const ts = this.timestamp()
    for (const approval of pending) {
      const frame: SessionEventInput = {
        ts,
        sessionId,
        turnId: approval.turnId,
        type: 'approval.resolved',
        payload: { approvalId: approval.approvalId, decision: 'deny', by: 'cancel' },
      }
      const seq = await this.store.append(sessionId, frame)
      foldEvent(state, { ...frame, seq })
    }
    for (const turnId of state.openTurnIds) {
      const frame: SessionEventInput = {
        ts,
        sessionId,
        turnId,
        type: 'turn.cancelled',
        payload: { turnId },
      }
      const seq = await this.store.append(sessionId, frame)
      foldEvent(state, { ...frame, seq })
    }
  }

  private async readChecked(sessionId: string): Promise<Event[]> {
    try {
      return await this.store.read(sessionId)
    } catch (err) {
      const mapped = this.mapCorrupt(sessionId, err)
      if (mapped !== undefined) throw mapped
      throw err
    }
  }

  private foldChecked(sessionId: string, frames: Event[]): SessionState {
    try {
      return fold(frames)
    } catch (err) {
      const mapped = this.mapCorrupt(sessionId, err)
      if (mapped !== undefined) throw mapped
      throw err
    }
  }

  /** Wrap a store/fold `SESSION_LOG_CORRUPT` failure; remembers the refusal. */
  private mapCorrupt(sessionId: string, err: unknown): SessionError | undefined {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      err.code === 'SESSION_LOG_CORRUPT'
    ) {
      this.corrupt.add(sessionId)
      // StorePort doubles prefix their message with the code; keep the bare text.
      const raw = err instanceof Error ? err.message : ''
      const prefix = 'SESSION_LOG_CORRUPT: '
      const message = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw
      return new SessionError(
        'SESSION_LOG_CORRUPT',
        message.length > 0 ? message : `log of '${sessionId}' is corrupt`,
      )
    }
    return undefined
  }

  private assertUsable(sessionId: string): void {
    if (this.corrupt.has(sessionId)) {
      throw new SessionError('SESSION_LOG_CORRUPT', `log of '${sessionId}' is corrupt`)
    }
    if (this.removed.has(sessionId)) {
      throw new SessionError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    }
  }

  private timestamp(): string {
    return new Date(this.clock.now()).toISOString()
  }
}

/**
 * Fork rewrite (R11/E4): new id in the envelope and in every `payload`
 * that carries a top-level `sessionId` (`session.*`, `question.asked`);
 * everything else in the payload is kept verbatim.
 */
function rewriteForFork(frame: Event, newId: string): SessionEventInput {
  if (frame.type === 'session.created' || frame.type === 'session.deleted') {
    return { ...frame, sessionId: newId, payload: { sessionId: newId } }
  }
  if (frame.type === 'session.updated') {
    return {
      ...frame,
      sessionId: newId,
      payload: { sessionId: newId, patch: frame.payload.patch },
    }
  }
  if (frame.type === 'question.asked') {
    return {
      ...frame,
      sessionId: newId,
      payload: { ...frame.payload, sessionId: newId },
    }
  }
  return { ...frame, sessionId: newId }
}

function defaultGenerateId(): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `s_${Date.now().toString(36)}${random}`
}
