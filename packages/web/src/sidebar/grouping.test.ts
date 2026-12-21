// Card F1.3 acceptance, grouping half: the pure pipeline is tested on fixed
// dates so the boundaries (今天 / 昨天 / 更早) and the pinned-first rule hold
// regardless of when the suite runs. Fixture dates are built against an
// explicit `now` passed to groupSessions.
import { describe, expect, it } from 'vitest'
import type { Session } from '@infinia/v2-protocol'

import {
  applySessionFilter,
  groupSessions,
  matchesSessionQuery,
  selectVisibleSessions,
  sortByPinnedThenRecency,
  titleMatchesQuery,
} from './grouping.js'

const NOW = new Date('2026-12-02T15:00:00')

function iso(date: Date): string {
  return date.toISOString()
}

function localDate(text: string): Date {
  return new Date(text)
}

let sequence = 0
function makeSession(overrides: Partial<Session> & { updatedAt: string }): Session {
  return {
    id: `s_test_${String(++sequence).padStart(3, '0')}`,
    title: '会话',
    model: 'deepseek-v4-flash',
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: overrides.updatedAt,
    // specs/projects R3 (card P1): the fixture session carries no project.
    projectId: null,
    ...overrides,
  }
}

describe('groupSessions', () => {
  it('buckets one session into each of today, yesterday and earlier', () => {
    const sessions = [
      makeSession({ title: '三天前', updatedAt: iso(localDate('2026-11-29T09:00:00')) }),
      makeSession({ title: '昨天', updatedAt: iso(localDate('2026-12-01T12:00:00')) }),
      makeSession({ title: '今天', updatedAt: iso(localDate('2026-12-02T08:00:00')) }),
    ]
    const groups = groupSessions(sessions, NOW)
    expect(groups.map((group) => group.id)).toEqual(['today', 'yesterday', 'earlier'])
    expect(groups.map((group) => group.sessions[0]?.title)).toEqual(['今天', '昨天', '三天前'])
  })

  it('puts pinned sessions at the front of their own group, newest first otherwise', () => {
    const sessions = [
      makeSession({ title: '更早置顶', pinned: true, updatedAt: iso(localDate('2026-11-20T09:00:00')) }),
      makeSession({ title: '昨天新', updatedAt: iso(localDate('2026-12-01T18:00:00')) }),
      makeSession({ title: '昨天旧', pinned: true, updatedAt: iso(localDate('2026-12-01T06:00:00')) }),
    ]
    const groups = groupSessions(sessions, NOW)
    const yesterday = groups.find((group) => group.id === 'yesterday')
    expect(yesterday?.sessions.map((session) => session.title)).toEqual(['昨天新', '昨天旧'])
    const earlier = groups.find((group) => group.id === 'earlier')
    expect(earlier?.sessions.map((session) => session.title)).toEqual(['更早置顶'])
  })

  it('treats the local midnight as the boundary, not a 24h age', () => {
    const sessions = [
      makeSession({ title: '今日凌晨', updatedAt: iso(localDate('2026-12-02T00:00:00')) }),
      makeSession({ title: '昨日深夜', updatedAt: iso(localDate('2026-12-01T23:59:00')) }),
    ]
    const groups = groupSessions(sessions, NOW)
    expect(groups.map((group) => group.sessions[0]?.title)).toEqual(['今日凌晨', '昨日深夜'])
  })
})

describe('applySessionFilter', () => {
  const archived = makeSession({ title: '已归档', archived: true, updatedAt: iso(NOW) })
  const pinned = makeSession({ title: '置顶会话', pinned: true, updatedAt: iso(NOW) })
  const plain = makeSession({ title: '普通会话', updatedAt: iso(NOW) })
  const sessions = [archived, pinned, plain]

  it('all shows unarchived sessions', () => {
    expect(applySessionFilter(sessions, 'all')).toEqual([pinned, plain])
  })
  it('pinned shows only unarchived pinned ones', () => {
    expect(applySessionFilter(sessions, 'pinned')).toEqual([pinned])
  })
  it('archived shows only archived ones', () => {
    expect(applySessionFilter(sessions, 'archived')).toEqual([archived])
  })
})

describe('matchesSessionQuery', () => {
  const session = makeSession({ title: '整理周报要点', model: 'DeepSeek-V4', updatedAt: iso(NOW) })

  it('matches the title case-insensitively', () => {
    expect(matchesSessionQuery(session, '周报')).toBe(true)
  })
  it('matches the model id case-insensitively', () => {
    expect(matchesSessionQuery(session, 'deepseek')).toBe(true)
  })
  it('rejects non-matching queries', () => {
    expect(matchesSessionQuery(session, '工作流')).toBe(false)
  })
})

// Card W-E (specs/web R164): the sidebar search filters TITLES only — no
// model fallback, unlike matchesSessionQuery whose wider contract (the old
// local pipeline) stays untouched.
describe('titleMatchesQuery', () => {
  const session = makeSession({ title: '部署脚本排查', model: 'DeepSeek-V4', updatedAt: iso(NOW) })

  it('matches the title case-insensitively', () => {
    expect(titleMatchesQuery(session, '脚本')).toBe(true)
    expect(titleMatchesQuery(session, '部署')).toBe(true)
  })
  it('trims the query before matching', () => {
    expect(titleMatchesQuery(session, '  脚本  ')).toBe(true)
  })
  it('an empty (or blank) query matches everything', () => {
    expect(titleMatchesQuery(session, '')).toBe(true)
    expect(titleMatchesQuery(session, '   ')).toBe(true)
  })
  it('a model-only match is NOT a title match (no fallback, R164)', () => {
    expect(titleMatchesQuery(session, 'deepseek')).toBe(false)
  })
  it('rejects non-matching queries', () => {
    expect(titleMatchesQuery(session, '工作流')).toBe(false)
  })
})

describe('selectVisibleSessions', () => {
  it('filters, searches and orders in one pass: pinned first, then recency', () => {
    const oldPinned = makeSession({ title: '周报 alpha', pinned: true, updatedAt: iso(localDate('2026-12-01T09:00:00')) })
    const newPinned = makeSession({ title: '周报 beta', pinned: true, updatedAt: iso(localDate('2026-12-01T20:00:00')) })
    const unrelated = makeSession({ title: '错误日志', updatedAt: iso(NOW) })
    const archived = makeSession({ title: '周报 gamma', archived: true, updatedAt: iso(NOW) })
    const visible = selectVisibleSessions([unrelated, oldPinned, newPinned, archived], 'all', '周报')
    expect(visible.map((session) => session.title)).toEqual(['周报 beta', '周报 alpha'])
  })
})

// specs/web R163 (card W-F): the sidebar list order is now three-tier —
// pinned first (unchanged); within pinned and within unpinned, sessions WITH
// `order` ascend FIRST and sessions WITHOUT `order` follow by recency; equal
// `order` values fall back to recency. (The name predates `order`; the
// consumers — projects.ts's grouping and ChatPage/GlobalShortcuts — keep the
// export.)
describe('sortByPinnedThenRecency (the R163 three-tier order)', () => {
  it('orders the acceptance fixture: P1(20), P2, then U2(5), U1(10), U3, U4', () => {
    const p1 = makeSession({ title: 'P1', pinned: true, order: 20, updatedAt: iso(localDate('2026-12-01T09:00:00')) })
    const p2 = makeSession({ title: 'P2', pinned: true, updatedAt: iso(localDate('2026-12-01T08:00:00')) })
    const u1 = makeSession({ title: 'U1', order: 10, updatedAt: iso(localDate('2026-12-01T07:00:00')) })
    const u2 = makeSession({ title: 'U2', order: 5, updatedAt: iso(localDate('2026-12-01T06:00:00')) })
    const u3 = makeSession({ title: 'U3', updatedAt: iso(localDate('2026-12-01T12:00:00')) })
    const u4 = makeSession({ title: 'U4', updatedAt: iso(localDate('2026-12-01T05:00:00')) })
    const sorted = sortByPinnedThenRecency([u4, u2, u3, p1, u1, p2])
    expect(sorted.map((session) => session.title)).toEqual(['P1', 'P2', 'U2', 'U1', 'U3', 'U4'])
  })

  it('ties in order fall back to updatedAt descending; never-ordered keep recency', () => {
    const tieOld = makeSession({ title: 'tie-old', order: 10, updatedAt: iso(localDate('2026-12-01T09:00:00')) })
    const tieNew = makeSession({ title: 'tie-new', order: 10, updatedAt: iso(localDate('2026-12-01T10:00:00')) })
    const sorted = sortByPinnedThenRecency([tieOld, tieNew])
    expect(sorted.map((session) => session.title)).toEqual(['tie-new', 'tie-old'])
  })

  it('archived sessions keep sorting with their group (archive changes nothing)', () => {
    const archivedOrdered = makeSession({ title: 'arch', archived: true, order: 1, updatedAt: iso(NOW) })
    const plain = makeSession({ title: 'plain', updatedAt: iso(localDate('2026-12-01T01:00:00')) })
    const sorted = sortByPinnedThenRecency([plain, archivedOrdered])
    expect(sorted.map((session) => session.title)).toEqual(['arch', 'plain'])
  })

  it('does not mutate the input array', () => {
    const first = makeSession({ title: 'a', updatedAt: iso(NOW) })
    const pinnedOld = makeSession({ title: 'b', pinned: true, updatedAt: iso(localDate('2026-11-01T09:00:00')) })
    const input = [first, pinnedOld]
    const sorted = sortByPinnedThenRecency(input)
    expect(sorted.map((session) => session.title)).toEqual(['b', 'a'])
    expect(input.map((session) => session.title)).toEqual(['a', 'b'])
  })
})
