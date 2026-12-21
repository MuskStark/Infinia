// specs/web R111–R112 acceptance, logic half (card P3): the project-driven
// grouping over GET /projects + GET /sessions (legacy sessions ride the
// host-bound project, R8), the per-project collapse persistence and the
// R114 no-project gate store. Pure modules — no rendering.
import { describe, expect, it, vi } from 'vitest'
import type { Project, Session } from '@infinia/v2-protocol'

import {
  UNASSIGNED_GROUP_ID,
  buildProjectGroups,
  directoryBasename,
  noProjectGateStore,
  resetNoProjectGateForTests,
  selectProjectScopeOfSession,
} from './projects.js'
import {
  PROJECT_COLLAPSE_STORAGE_KEY,
  collapsedProjectsStore,
  resetCollapsedProjectsForTests,
} from './projectCollapse.js'

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString()
}

let sessionSequence = 0
function makeSession(overrides: Partial<Session> & { updatedAt: string }): Session {
  sessionSequence += 1
  return {
    id: `s_fix_${String(sessionSequence).padStart(3, '0')}`,
    title: `会话 ${sessionSequence}`,
    model: null,
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: overrides.updatedAt,
    projectId: null,
    ...overrides,
  }
}

let projectSequence = 0
function makeProject(overrides: Partial<Project>): Project {
  projectSequence += 1
  return {
    id: `p_fix_${String(projectSequence).padStart(3, '0')}`,
    name: `项目 ${projectSequence}`,
    directory: `/tmp/proj-${projectSequence}`,
    createdAt: '2026-12-09T08:00:00Z',
    updatedAt: '2026-12-09T08:00:00Z',
    ...overrides,
  }
}

const HOST_ROOT = '/tmp/host-ws'

describe('directoryBasename', () => {
  it('returns the last path segment for posix and windows separators', () => {
    expect(directoryBasename('/tmp/proj-a')).toBe('proj-a')
    expect(directoryBasename('C:\\Users\\phoebe\\demo')).toBe('demo')
    expect(directoryBasename('/tmp/proj-a/')).toBe('proj-a')
    expect(directoryBasename('/')).toBe('/')
  })
})

describe('buildProjectGroups (R111/R112)', () => {
  const projectA = makeProject({ id: 'p_a', name: '项目 A', directory: '/tmp/proj-a' })
  const projectB = makeProject({ id: 'p_b', name: '项目 B', directory: '/tmp/proj-b' })
  const hostProject = makeProject({ id: 'p_host', name: 'host-ws', directory: HOST_ROOT })

  it('groups sessions under their project in the server order, pinned first inside', () => {
    const a1 = makeSession({ title: 'a1', projectId: 'p_a', updatedAt: minutesAgo(30) })
    const a2 = makeSession({ title: 'a2', projectId: 'p_a', updatedAt: minutesAgo(10) })
    const aPinned = makeSession({ title: 'a-pinned', projectId: 'p_a', pinned: true, updatedAt: minutesAgo(60) })
    const b1 = makeSession({ title: 'b1', projectId: 'p_b', updatedAt: minutesAgo(5) })
    // The server list order is global pinned/recency; the grouping must keep
    // the pinned-first rule INSIDE each project group.
    const groups = buildProjectGroups([projectA, projectB], [b1, a2, aPinned, a1], null)
    expect(groups.map((group) => group.id)).toEqual(['p_a', 'p_b'])
    expect(groups[0]!.sessions.map((session) => session.id)).toEqual([aPinned.id, a2.id, a1.id])
    expect(groups[1]!.sessions.map((session) => session.id)).toEqual([b1.id])
  })

  it('sorts each group by the R163 three-tier order: ordered sessions first, never-ordered by recency', () => {
    // specs/web R163 (card W-F): within a project group, sessions with
    // `order` ascend ahead of sessions without one; the never-ordered follow
    // by updatedAt descending.
    const u1 = makeSession({ title: 'u1', projectId: 'p_a', order: 10, updatedAt: minutesAgo(50) })
    const u2 = makeSession({ title: 'u2', projectId: 'p_a', order: 5, updatedAt: minutesAgo(60) })
    const pinned = makeSession({ title: 'pinned', projectId: 'p_a', pinned: true, updatedAt: minutesAgo(90) })
    const newest = makeSession({ title: 'newest', projectId: 'p_a', updatedAt: minutesAgo(1) })
    const older = makeSession({ title: 'older', projectId: 'p_a', updatedAt: minutesAgo(30) })
    const groups = buildProjectGroups([projectA], [newest, u1, older, u2, pinned], null)
    expect(groups[0]!.sessions.map((session) => session.title)).toEqual([
      'pinned',
      'u2',
      'u1',
      'newest',
      'older',
    ])
  })

  it('renders an empty project as a group without sessions (R111 ③)', () => {
    const groups = buildProjectGroups([projectA], [], null)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.id).toBe('p_a')
    expect(groups[0]!.sessions).toEqual([])
  })

  it('shows legacy sessions under the project whose directory equals the host root (R112)', () => {
    const legacy = makeSession({ title: '旧会话', projectId: null, updatedAt: minutesAgo(2) })
    const groups = buildProjectGroups([hostProject, projectA], [legacy], HOST_ROOT)
    expect(groups.map((group) => group.id)).toEqual(['p_host', 'p_a'])
    expect(groups[0]!.sessions.map((session) => session.id)).toEqual([legacy.id])
  })

  it('trails an unassigned group when no project matches the host root (R112)', () => {
    const legacy = makeSession({ title: '旧会话', projectId: null, updatedAt: minutesAgo(2) })
    const groups = buildProjectGroups([projectA], [legacy], HOST_ROOT)
    expect(groups.map((group) => group.id)).toEqual(['p_a', UNASSIGNED_GROUP_ID])
    expect(groups[1]!.project).toBeNull()
    expect(groups[1]!.sessions.map((session) => session.id)).toEqual([legacy.id])
  })

  it('drops the unassigned group when there are no legacy sessions', () => {
    const owned = makeSession({ title: 'a1', projectId: 'p_a', updatedAt: minutesAgo(2) })
    expect(buildProjectGroups([projectA], [owned], HOST_ROOT).map((group) => group.id)).toEqual(['p_a'])
    expect(buildProjectGroups([], [], HOST_ROOT)).toEqual([])
  })
})

describe('selectProjectScopeOfSession (R114 default resolution)', () => {
  const hostProject = makeProject({ id: 'p_host', name: 'host-ws', directory: HOST_ROOT })

  it('uses the open session project id', () => {
    const owned = makeSession({ projectId: 'p_a', updatedAt: minutesAgo(2) })
    expect(selectProjectScopeOfSession(owned, [hostProject], HOST_ROOT)).toBe('p_a')
  })

  it('maps a legacy session to the host-root project (the group it displays under)', () => {
    const legacy = makeSession({ projectId: null, updatedAt: minutesAgo(2) })
    expect(selectProjectScopeOfSession(legacy, [hostProject], HOST_ROOT)).toBe('p_host')
  })

  it('yields undefined for a legacy session in the unassigned group', () => {
    const legacy = makeSession({ projectId: null, updatedAt: minutesAgo(2) })
    expect(selectProjectScopeOfSession(legacy, [], HOST_ROOT)).toBeUndefined()
  })

  it('yields undefined with no open session (home route: POST {} resolves)', () => {
    expect(selectProjectScopeOfSession(null, [hostProject], HOST_ROOT)).toBeUndefined()
  })
})

describe('collapsedProjectsStore (R111 ③/E218)', () => {
  it('collapses and expands one project, persisting to localStorage', () => {
    resetCollapsedProjectsForTests()
    expect(collapsedProjectsStore.isCollapsed('p_a')).toBe(false)
    collapsedProjectsStore.setCollapsed('p_a', true)
    expect(collapsedProjectsStore.isCollapsed('p_a')).toBe(true)
    expect(JSON.parse(localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY) ?? '[]')).toEqual(['p_a'])
    collapsedProjectsStore.setCollapsed('p_a', false)
    expect(collapsedProjectsStore.isCollapsed('p_a')).toBe(false)
    expect(localStorage.getItem(PROJECT_COLLAPSE_STORAGE_KEY)).toBe('[]')
  })

  it('collapse-all and expand-all write the full set and notify', () => {
    resetCollapsedProjectsForTests()
    const listener = vi.fn()
    const unsubscribe = collapsedProjectsStore.subscribe(listener)
    collapsedProjectsStore.collapseAll(['p_a', 'p_b', '__unassigned__'])
    expect(collapsedProjectsStore.isCollapsed('p_b')).toBe(true)
    expect(listener).toHaveBeenCalled()
    collapsedProjectsStore.expandAll()
    expect(collapsedProjectsStore.getCollapsedIds()).toEqual([])
    unsubscribe()
  })

  it('restores the persisted set on reset (the mount contract)', () => {
    localStorage.setItem(PROJECT_COLLAPSE_STORAGE_KEY, JSON.stringify(['p_a']))
    resetCollapsedProjectsForTests()
    expect(collapsedProjectsStore.isCollapsed('p_a')).toBe(true)
    expect(collapsedProjectsStore.isCollapsed('p_b')).toBe(false)
    localStorage.removeItem(PROJECT_COLLAPSE_STORAGE_KEY)
    resetCollapsedProjectsForTests()
  })

  it('ignores a corrupted payload', () => {
    localStorage.setItem(PROJECT_COLLAPSE_STORAGE_KEY, 'not-json')
    resetCollapsedProjectsForTests()
    expect(collapsedProjectsStore.getCollapsedIds()).toEqual([])
    localStorage.removeItem(PROJECT_COLLAPSE_STORAGE_KEY)
  })
})

describe('noProjectGateStore (R114/E223)', () => {
  it('flips the blocked flag and notifies', () => {
    resetNoProjectGateForTests()
    expect(noProjectGateStore.isBlocked()).toBe(false)
    const listener = vi.fn()
    const unsubscribe = noProjectGateStore.subscribe(listener)
    noProjectGateStore.setBlocked(true)
    expect(noProjectGateStore.isBlocked()).toBe(true)
    expect(listener).toHaveBeenCalled()
    noProjectGateStore.setBlocked(false)
    expect(noProjectGateStore.isBlocked()).toBe(false)
    unsubscribe()
    resetNoProjectGateForTests()
  })
})
