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

describe('sortByPinnedThenRecency', () => {
  it('does not mutate the input array', () => {
    const first = makeSession({ title: 'a', updatedAt: iso(NOW) })
    const pinnedOld = makeSession({ title: 'b', pinned: true, updatedAt: iso(localDate('2026-11-01T09:00:00')) })
    const input = [first, pinnedOld]
    const sorted = sortByPinnedThenRecency(input)
    expect(sorted.map((session) => session.title)).toEqual(['b', 'a'])
    expect(input.map((session) => session.title)).toEqual(['a', 'b'])
  })
})
