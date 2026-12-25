// Server-data hooks for the chat page (card F2.1): the session detail, the
// session list for the list bar, the chat settings group, and the session
// actions the list bar menu fires. Query keys mirror the protocol resources;
// every mutation invalidates the list (and the affected detail) so the next
// render refetches the server truth.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Api, ApiError } from '@infinia/v2-client'
import type { ChatSettings, Session, SessionList, SettingsDocument, UpdateSessionBody, Workspace } from '@infinia/v2-protocol'

import { useApi } from './api.js'

export const SESSIONS_QUERY_KEY = ['sessions'] as const
export const SETTINGS_QUERY_KEY = ['settings'] as const
export const WORKSPACE_QUERY_KEY = ['workspace'] as const

export function sessionQueryKey(sessionId: string): readonly [string, string] {
  return ['sessions', sessionId]
}

/**
 * The session list for the list bar. `archived: true` asks the server to
 * include archived sessions — the bar's 已归档 filter works on the full
 * list locally (R29: omitting the flag returns unarchived sessions only).
 *
 * X-V real-render fix (2026-12-16): the server pages `GET /sessions`
 * (50 per page by default, specs/http route table) and this query used to
 * take only the FIRST page — a host with more than 50 sessions silently
 * hid the older ones from the bar and left the R164 全量列表 premise and
 * the R165 120-row sidebar threshold unreachable in the real app. The
 * fetcher follows `nextCursor` until the envelope is exhausted (the page
 * cap guards against a looping cursor); the hook still returns ONE
 * `SessionList`, so every consumer (sidebar grouping, pin/sort, tab bar)
 * is unchanged.
 */
const SESSIONS_MAX_PAGES = 100

export async function fetchAllSessions(api: Api, signal: AbortSignal): Promise<SessionList> {
  let page = await api.sessions.listSessions({ archived: true }, { signal })
  for (let pages = 1; page.nextCursor != null && pages < SESSIONS_MAX_PAGES; pages += 1) {
    const next = await api.sessions.listSessions({ archived: true, cursor: page.nextCursor }, { signal })
    page = { items: [...page.items, ...next.items], nextCursor: next.nextCursor }
  }
  return page
}

export function useSessionsQuery() {
  const api = useApi()
  return useQuery<SessionList, ApiError>({
    queryKey: SESSIONS_QUERY_KEY,
    queryFn: ({ signal }) => fetchAllSessions(api, signal),
  })
}

/** One session by id; disabled while there is none (the new-session page). */
export function useSessionQuery(sessionId: string | null) {
  const api = useApi()
  return useQuery<Session, ApiError>({
    queryKey: sessionQueryKey(sessionId ?? ''),
    queryFn: ({ signal }) => api.sessions.getSession(sessionId ?? '', { signal }),
    enabled: sessionId !== null,
  })
}

/** The chat group of the settings document (default model, default sandbox). */
export function useChatSettingsQuery() {
  const api = useApi()
  return useQuery<SettingsDocument, ApiError, ChatSettings>({
    queryKey: SETTINGS_QUERY_KEY,
    queryFn: ({ signal }) => api.settings.getSettings({ signal }),
    select: (document) => document.chat,
  })
}

/** The app-level workspace binding; `name` is null while unbound (R16). */
export function useWorkspaceQuery(sessionId?: string | null) {
  const api = useApi()
  return useQuery<Workspace, ApiError>({
    // A session reads its own project's binding (specs/projects R10).
    queryKey: [...WORKSPACE_QUERY_KEY, sessionId ?? 'host'],
    queryFn: ({ signal }) => api.workspace.getWorkspace(sessionId === null || sessionId === undefined ? {} : { sessionId }, { signal }),
  })
}

export interface SessionActions {
  pin(sessionId: string): void
  unpin(sessionId: string): void
  archive(sessionId: string): void
  rename(sessionId: string, title: string): void
  remove(sessionId: string): void
}

/**
 * The list-bar menu actions as fire-and-forget mutations. Each PATCH/DELETE
 * invalidates the session list afterwards; a removed session's detail cache
 * entry is dropped outright.
 */
export function useSessionActions(): SessionActions {
  const api = useApi()
  const queryClient = useQueryClient()

  const update = useMutation({
    mutationFn: ({ sessionId, body }: { sessionId: string; body: UpdateSessionBody }) =>
      api.sessions.updateSession(sessionId, body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
    },
  })
  const remove = useMutation({
    mutationFn: (sessionId: string) => api.sessions.deleteSession(sessionId),
    onSettled: (_data, _error, sessionId) => {
      queryClient.removeQueries({ queryKey: sessionQueryKey(sessionId) })
      void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
    },
  })

  return {
    pin: (sessionId) => update.mutate({ sessionId, body: { pinned: true } }),
    unpin: (sessionId) => update.mutate({ sessionId, body: { pinned: false } }),
    archive: (sessionId) => update.mutate({ sessionId, body: { archived: true } }),
    rename: (sessionId, title) => update.mutate({ sessionId, body: { title } }),
    remove: (sessionId) => remove.mutate(sessionId),
  }
}
