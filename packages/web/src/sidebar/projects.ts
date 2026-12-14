/*
 * Project-driven sidebar domain logic (specs/web R111–R114, card P3): the
 * grouping of GET /sessions under GET /projects (R112 for the legacy
 * `projectId: null` sessions), the R114 default-project resolution for the
 * new-session action, and the R114 no-project gate store. Pure domain plus
 * react-query hooks — the rendering lives in SessionSidebar/ProjectRow.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type { ApiError } from '@infinia/v2-client'
import type { Project, Session } from '@infinia/v2-protocol'

import { sortByPinnedThenRecency } from './grouping.js'
import { useApi } from '../chat/session/api.js'

/** The trailing group id for legacy sessions with no matching project (R112). */
export const UNASSIGNED_GROUP_ID = '__unassigned__'

export interface ProjectSessionGroup {
  /** The group id: the project id, or `__unassigned__` (R112). */
  id: string
  /** The project; `null` = the trailing 未归属对话 group. */
  project: Project | null
  /** The project's sessions, pinned-first then recency (R111: flat, no date buckets). */
  sessions: Session[]
}

/** The directory's basename (the project default name and the band subtitle). */
export function directoryBasename(directory: string): string {
  const trimmed = directory.replace(/[\\/]+$/, '')
  if (trimmed === '') return directory === '' ? '' : '/'
  const start = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const base = start === -1 ? trimmed : trimmed.slice(start + 1)
  return base === '' ? '/' : base
}

/**
 * R111/R112: the sidebar groups. Projects arrive in the server's R5 order
 * and keep it; sessions are filtered per project into pinned-first flat
 * lists. Legacy sessions (`projectId: null`) ride the project whose
 * `directory` equals the host-bound root (R8), or trail in the
 * 未归属对话 group when no project matches.
 */
export function buildProjectGroups(
  projects: Project[],
  sessions: Session[],
  hostRootPath: string | null,
): ProjectSessionGroup[] {
  const groups: ProjectSessionGroup[] = projects.map((project) => ({
    id: project.id,
    project,
    sessions: [],
  }))
  const hostProject =
    hostRootPath === null ? undefined : projects.find((project) => project.directory === hostRootPath)
  const legacy: Session[] = []
  for (const session of sessions) {
    const projectId = session.projectId
    if (projectId !== null) {
      groups.find((group) => group.id === projectId)?.sessions.push(session)
    } else {
      legacy.push(session)
    }
  }
  for (const group of groups) {
    group.sessions = sortByPinnedThenRecency(group.sessions)
  }
  const orderedLegacy = sortByPinnedThenRecency(legacy)
  if (hostProject !== undefined) {
    const hostGroup = groups.find((group) => group.id === hostProject.id)
    hostGroup?.sessions.push(...orderedLegacy)
  } else if (orderedLegacy.length > 0) {
    groups.push({ id: UNASSIGNED_GROUP_ID, project: null, sessions: orderedLegacy })
  }
  return groups
}

/**
 * R114: the default new-session target from the open session's placement —
 * its own project, the host-root project for a legacy session, or `undefined`
 * when the POST /sessions {} default resolution applies (home route,
 * unassigned legacy session).
 */
export function selectProjectScopeOfSession(
  session: Session | null,
  projects: Project[],
  hostRootPath: string | null,
): string | undefined {
  if (session === null) return undefined
  if (session.projectId !== null) return session.projectId
  if (hostRootPath === null) return undefined
  const hostProject = projects.find((project) => project.directory === hostRootPath)
  return hostProject?.id
}

// ─── Projects resource (specs/projects R5/R11: no SSE, refetch after changes) ──

export const PROJECTS_QUERY_KEY = ['projects'] as const

export function useProjectsQuery() {
  const api = useApi()
  return useQuery<{ items: Project[] }, ApiError>({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: ({ signal }) => api.projects.listProjects({ signal }),
  })
}

export interface ProjectActions {
  createProject(body: { directory: string; name?: string }): Promise<Project>
  renameProject(projectId: string, name: string): Promise<Project>
  removeProject(projectId: string, options?: { deleteSessions?: boolean }): Promise<void>
}

/**
 * Fire-and-forget project mutations (R6/R7): every success refetches the
 * projects list (R11 — projects publish no SSE events); a cascade delete
 * also refetches the sessions.
 */
export function useProjectActions(): ProjectActions {
  const api = useApi()
  const queryClient = useQueryClient()

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY })
  }

  const create = useMutation({
    mutationFn: (body: { directory: string; name?: string }) => api.projects.createProject(body),
    onSettled: invalidate,
  })
  const rename = useMutation({
    mutationFn: ({ projectId, name }: { projectId: string; name: string }) =>
      api.projects.renameProject(projectId, name),
    onSettled: invalidate,
  })
  const remove = useMutation({
    mutationFn: ({ projectId, deleteSessions }: { projectId: string; deleteSessions?: boolean }) =>
      api.projects.removeProject(projectId, deleteSessions === true ? { deleteSessions: true } : {}),
    onSettled: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ['sessions'] })
    },
  })

  return {
    createProject: (body) => create.mutateAsync(body),
    renameProject: (projectId, name) => rename.mutateAsync({ projectId, name }),
    removeProject: (projectId, options) => remove.mutateAsync({ projectId, ...options }),
  }
}

// ─── R114 no-project gate: POST /sessions answered UNPROCESSABLE_NO_PROJECT ──

const gateListeners = new Set<() => void>()
let gateBlocked = false

function notifyGate(): void {
  for (const listener of gateListeners) listener()
}

/** Test isolation: clears the gate between tests. */
export function resetNoProjectGateForTests(): void {
  gateBlocked = false
  notifyGate()
}

/**
 * The R114 empty-state gate. `useNewSessionAction` sets it when the server
 * answers UNPROCESSABLE_NO_PROJECT (no toast, no retry); the chat page
 * renders the 新建一个项目开始 empty state while it is set and a session
 * route clears it again.
 */
export const noProjectGateStore = {
  isBlocked(): boolean {
    return gateBlocked
  },
  setBlocked(blocked: boolean): void {
    if (blocked === gateBlocked) return
    gateBlocked = blocked
    notifyGate()
  },
  subscribe(listener: () => void): () => void {
    gateListeners.add(listener)
    return () => {
      gateListeners.delete(listener)
    }
  },
}

export function useNoProjectGate(): boolean {
  return useSyncExternalStore(
    (listener) => noProjectGateStore.subscribe(listener),
    noProjectGateStore.isBlocked,
  )
}
