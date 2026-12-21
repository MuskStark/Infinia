/*
 * Session list domain logic (card F1.3) — written for this project; the
 * upstream Sidebar files carry no session grouping, so this is new code
 * built from the card text and the ui-v1 mockup (archived outside the repository)
 * (今天 / 昨天 / 更早 group labels, pinned rows first).
 */
import type { Session } from '@infinia/v2-protocol'

/** Which slice of the session list the title row shows. */
export type SessionListFilter = 'all' | 'pinned' | 'archived'

export type SessionGroupId = 'today' | 'yesterday' | 'earlier'

export interface SessionGroup {
  id: SessionGroupId
  sessions: Session[]
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The sidebar's list order (specs/web R163, card W-F): pinned first
 * (unchanged); within pinned and within unpinned, sessions WITH `order`
 * ascend FIRST and sessions WITHOUT `order` follow ordered by `updatedAt`
 * descending; equal `order` values fall back to recency. Archive state
 * changes nothing (archived rows keep sorting with their group). The export
 * name predates the `order` field; its consumers (projects.ts's grouping,
 * ChatPage's R104 fallback, GlobalShortcuts) keep compiling unchanged —
 * without `order` values the result is exactly the old pinned→recency order.
 */
export function sortByPinnedThenRecency(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const aOrder = a.order
    const bOrder = b.order
    if (aOrder !== undefined && bOrder !== undefined && aOrder !== bOrder) return aOrder < bOrder ? -1 : 1
    if (aOrder !== undefined && bOrder === undefined) return -1
    if (aOrder === undefined && bOrder !== undefined) return 1
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1
    return 0
  })
}

/** Local filter that mirrors GET /sessions semantics (R29): `all` and
 *  `pinned` show unarchived sessions, `archived` shows only archived ones. */
export function applySessionFilter(sessions: Session[], filter: SessionListFilter): Session[] {
  if (filter === 'archived') return sessions.filter((session) => session.archived)
  return sessions.filter((session) => !session.archived && (filter === 'all' || session.pinned))
}

/** Case-insensitive substring match on the TITLE only (specs/web R164, card
 *  W-E): the sidebar search filters titles with no model fallback — unlike
 *  matchesSessionQuery below, whose wider contract (the old local pipeline)
 *  stays untouched. */
export function titleMatchesQuery(session: Session, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase()
  if (query === '') return true
  return session.title.toLowerCase().includes(query)
}

/** Case-insensitive substring match on title and model id. */
export function matchesSessionQuery(session: Session, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase()
  if (query === '') return true
  return (
    titleMatchesQuery(session, rawQuery) ||
    (session.model !== null && session.model.toLowerCase().includes(query))
  )
}

/** The full local pipeline the sidebar renders: filter → search → order. */
export function selectVisibleSessions(
  sessions: Session[],
  filter: SessionListFilter,
  query: string,
): Session[] {
  return sortByPinnedThenRecency(applySessionFilter(sessions, filter).filter((session) => matchesSessionQuery(session, query)))
}

function startOfLocalDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

/**
 * Buckets by local calendar day of `updatedAt`: today, yesterday, and
 * everything older. Empty groups are dropped; each bucket keeps the
 * pinned-first order the caller supplied.
 */
export function groupSessions(sessions: Session[], now: Date): SessionGroup[] {
  const startOfToday = startOfLocalDay(now)
  const startOfYesterday = startOfToday - DAY_MS
  const buckets: Record<SessionGroupId, Session[]> = { today: [], yesterday: [], earlier: [] }
  for (const session of sessions) {
    const updatedAt = Date.parse(session.updatedAt)
    if (updatedAt >= startOfToday) buckets.today.push(session)
    else if (updatedAt >= startOfYesterday) buckets.yesterday.push(session)
    else buckets.earlier.push(session)
  }
  return (['today', 'yesterday', 'earlier'] as const)
    .map((id) => ({ id, sessions: buckets[id] }))
    .filter((group) => group.sessions.length > 0)
}
