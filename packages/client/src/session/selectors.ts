// Derived reads over the SessionView (frontend plan §2.3, card F0.5).
// Components select from the view; they never walk events themselves.
// specs/web R27 adds the list-resource reads the new-session action needs.
import type { Session } from '@infinia/v2-protocol'

import type { ActivityStep, PendingApproval, SessionView, UserMessageEntry } from './view.js'

/** Approvals that still await a decision (no resolution recorded yet). */
export function selectPendingApprovals(view: SessionView): PendingApproval[] {
  return view.approvals.filter((approval) => approval.resolution === undefined)
}

/** The user's own inputs from the timeline, in arrival order. */
export function selectUserMessages(view: SessionView): UserMessageEntry[] {
  return view.timeline.filter((entry): entry is UserMessageEntry => entry.kind === 'user-message')
}

/** `durationMs` of a finished turn, or null while it is unknown or running. */
export function selectTurnDuration(view: SessionView, turnId: string): number | null {
  const duration = view.turnDurations[turnId]
  return duration === undefined ? null : duration
}

/** Fraction of the context window in use, or null when unknown. */
export function selectContextRatio(view: SessionView): number | null {
  const { contextWindow, inputTokens, outputTokens } = view.usage
  if (contextWindow === null || contextWindow === 0) return null
  return (inputTokens + outputTokens) / contextWindow
}

/** True while the session is occupied (running or awaiting an approval). */
export function selectIsBusy(view: SessionView): boolean {
  return view.status !== 'idle' && view.status !== 'cancelled'
}

/**
 * Activity steps for a turn. The view tracks only the live turn's activity,
 * so a turnId matches while it is the current turn; without a turnId all
 * steps are returned.
 */
export function selectActivityForTurn(view: SessionView, turnId?: string): ActivityStep[] {
  if (turnId === undefined) return view.activity
  return view.turnId === turnId ? view.activity : []
}

/**
 * specs/web R27: whether the list resource is an EMPTY session — created and
 * never used. `Session` carries no turn signal, so emptiness is derived from
 * what the resource does have: no title, no live turn (`idle`), and no
 * activity after creation (`updatedAt === createdAt` — every turn or PATCH
 * emits a frame and the fold bumps `updatedAt` with its timestamp).
 */
export function selectIsEmptySessionResource(session: Session): boolean {
  return session.title === '' && session.status === 'idle' && session.updatedAt === session.createdAt
}

/**
 * specs/web R27: the reuse target of the new-session action — the empty
 * session with the latest `updatedAt`, or `undefined` when the list has
 * none. Deliberately not "first in list order": the server orders pinned
 * first, so order alone can miss a newer unpinned empty session.
 */
export function selectNewestEmptySession(sessions: readonly Session[]): Session | undefined {
  let newest: Session | undefined
  for (const session of sessions) {
    if (!selectIsEmptySessionResource(session)) continue
    if (newest === undefined || session.updatedAt > newest.updatedAt) newest = session
  }
  return newest
}
