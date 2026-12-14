/*
 * The shared "new session" action (specs/web R27; R114, card P3, made it
 * project-driven). Design reference Cherry Studio
 * `src/renderer/pages/home/HomePage.tsx` `handleCreateEmptyTopic` /
 * `POST /topics/reusable-placeholder` (main@d8130a121a27e6cab56139b4d9b5ea42b7b25cca,
 * AGPL-3.0) — read-only reference, structure only; the emptiness decision is
 * derived here from our own session list resource (no upstream code).
 *
 * Entry points (R104/R111): the per-project「＋ 新对话」rows, the header
 * 「⋯」menu's 新对话 item (ChatPage), the global Cmd/Ctrl+N shortcut
 * (shortcuts/GlobalShortcuts), and — since R109 — the home route's bootstrap
 * (`useHomeSessionBootstrap`). The action gained the R114 projectId
 * parameter: an explicit target scopes the reuse-or-create to THAT project
 * (per-project「＋ 新对话」rows, the R115 band dropdown); without one the
 * target resolves from the caches — the open session's project, the
 * host-root project for a legacy session (R112 placement), or `undefined`
 * (home route) which lets `POST /sessions {}` apply the server default (R9).
 *
 * 1. The open session is still empty (untitled, view has no turn) AND it
 *    belongs to the target project (an explicit target never steals another
 *    project's empty session) — reuse it. The view check covers sessions
 *    whose `updatedAt` a model/sandbox PATCH already advanced.
 * 2. Otherwise the newest empty session from the cached list INSIDE the
 *    target project (any project when the default resolution applies),
 *    entered without any request.
 * 3. Otherwise POST /api/v1/sessions with `{}` or `{projectId}`, seed the
 *    detail cache and invalidate the list, then navigate to
 *    `/sessions/<id>`. A failure only toasts the 创建会话失败 toast —
 *    except 422 UNPROCESSABLE_NO_PROJECT (R114): the no-project gate store
 *    flips and the chat page renders the 新建一个项目开始 empty state (no
 *    toast, no retry); the gate clears on the next successful create or an
 *    open session.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError } from '@infinia/v2-client'
import type { Project, Session, SessionList } from '@infinia/v2-protocol'
import { selectNewestEmptySession } from '@infinia/v2-client'
import { useToast } from '@infinia/v2-ui'

import {
  launchGateBlocksBootstrap,
  subscribeLaunchGate,
} from '../../app/launchGate.js'
import { PROJECTS_QUERY_KEY, noProjectGateStore, selectProjectScopeOfSession } from '../../sidebar/projects.js'
import { useOptionalApi } from './api.js'
import { SESSIONS_QUERY_KEY, WORKSPACE_QUERY_KEY, sessionQueryKey, useSessionsQuery } from './queries.js'
import { useSessionView } from './viewStore.js'

export function useNewSessionAction(sessionId: string | null): (projectIdOverride?: string) => void {
  // Optional on purpose: the R115 title band mounts this hook in bare
  // previews too (no ApiProvider above it); every reachable entry point
  // there is gated behind the Api-presence check, so a null Api only
  // neutralises the create path.
  const api = useOptionalApi()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { t } = useTranslation()
  const view = useSessionView(sessionId)
  // One create in flight at a time: a double-click must not mint two
  // sessions (the same guard Cherry's isCreatingTopicRef provides).
  const inFlight = useRef(false)

  return useCallback(
    (projectIdOverride?: string): void => {
      if (inFlight.current) return
      // R114: the target project — explicit argument first, then the open
      // session's placement, all from caches (no extra requests). A
      // non-string argument (Radix hands its onSelect event through when a
      // menu item binds the action directly) falls back to the default
      // resolution instead of leaking into the POST body.
      const override = typeof projectIdOverride === 'string' && projectIdOverride !== '' ? projectIdOverride : undefined
      const current =
        sessionId === null ? null : (queryClient.getQueryData<Session>(sessionQueryKey(sessionId)) ?? null)
      const scope =
        override ??
        selectProjectScopeOfSession(
          current,
          queryClient.getQueryData<{ items: Project[] }>(PROJECTS_QUERY_KEY)?.items ?? [],
          queryClient.getQueryData<{ rootPath: string | null }>(WORKSPACE_QUERY_KEY)?.rootPath ?? null,
        )
      // (1) The open session is the reuse target while it never started a
      // turn — but only when it belongs to the requested project.
      const currentIsEmpty =
        current !== null &&
        current.title === '' &&
        view.timeline.length === 0 &&
        Object.keys(view.turnStartedAt).length === 0
      if (currentIsEmpty && sessionId !== null && (scope === undefined || current.projectId === scope)) {
        noProjectGateStore.setBlocked(false)
        void navigate({ to: '/sessions/$id', params: { id: sessionId } })
        return
      }
      // (2) The newest empty session inside the target project already in
      // the cached list; without a scope the server default decides, so any
      // empty session qualifies (the R109 refresh contract keeps working).
      const items = queryClient.getQueryData<SessionList>(SESSIONS_QUERY_KEY)?.items ?? []
      const candidates =
        scope === undefined ? items : items.filter((session) => session.projectId === scope)
      const reuse = selectNewestEmptySession(candidates.filter((session) => session.id !== sessionId))
      if (reuse !== undefined) {
        noProjectGateStore.setBlocked(false)
        void navigate({ to: '/sessions/$id', params: { id: reuse.id } })
        return
      }
      // (3) Mint a real session — the header pickers need one to bind to.
      // (No Api in a bare preview: the band never exposes the action there.)
      if (api === null) return
      inFlight.current = true
      api.sessions
        .createSession(scope === undefined ? {} : { projectId: scope })
        .then((created) => {
          inFlight.current = false
          noProjectGateStore.setBlocked(false)
          // Seed the detail cache so the header controls render at once, and
          // refresh the shared list (sidebar, band) like the composer does.
          queryClient.setQueryData(sessionQueryKey(created.id), created)
          void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
          void navigate({ to: '/sessions/$id', params: { id: created.id } })
        })
        .catch((error: unknown) => {
          inFlight.current = false
          // R114: without any project the page shows the 新建一个项目开始
          // empty state instead — no toast, no retry loop.
          if (error instanceof ApiError && error.code === 'UNPROCESSABLE_NO_PROJECT') {
            noProjectGateStore.setBlocked(true)
            return
          }
          toast.error(t('app.chat.attach.createFailed'))
        })
    },
    [api, navigate, queryClient, toast, t, sessionId, view],
  )
}

/**
 * The home route's boot into a real session (specs/web R109, card U17, kept
 * by R114): the user-reported「首次进入界面，模型/工作区等均不可操作」defect
 * — since R104 removed the tab strip's「＋」, the first entry sat on `/` with
 * no session id, so the header rendered only the inert static entries and no
 * 计划 toggle. The fix runs the R27 reuse-or-create action once per `/`
 * mount as soon as the session list resource has loaded — the reuse step
 * sees the server truth, so a reload of `/` re-enters the empty session it
 * already created instead of minting a cascade of empties. With no project
 * anywhere the create answers UNPROCESSABLE_NO_PROJECT and the R114 gate
 * takes over (E223): no toast, the 新建一个项目开始 empty state, at most one
 * POST per mount.
 */
export function useHomeSessionBootstrap(sessionId: string | null): void {
  const onNewSession = useNewSessionAction(sessionId)
  const sessionsQuery = useSessionsQuery()
  const booted = useRef(false)
  // R142 (specs/web, launchGate.ts): on the root landing the §9.4 launch
  // decision decides between reopening the last session and staying here —
  // the bootstrap must not reuse/mint an empty session before it resolves.
  // Not armed outside the shell (bare previews, ChatPage-only tests).
  const launchGateBlocks = useSyncExternalStore(
    subscribeLaunchGate,
    launchGateBlocksBootstrap,
    () => false,
  )

  useEffect(() => {
    if (sessionId !== null || booted.current) return
    if (launchGateBlocks) return
    // Wait for the list resource: deciding on an empty cache would race the
    // first fetch and mint a duplicate next to an existing empty session.
    if (sessionsQuery.data === undefined) return
    booted.current = true
    onNewSession()
  }, [sessionId, sessionsQuery.data, onNewSession, launchGateBlocks])
}
