// The chat page (cards F2.1 + F2.2 + F2.3 + F2.11/F2.13 wiring; card U12 /
// specs/web R104: the main window has no tabs — one conversation shows here
// and switching happens through the sidebar list): one component for both
// `/sessions/:id` and the new-session form at `/`. Owns the server wiring —
// the session detail, the list-bar data with its menu actions (delete behind
// a confirm dialog), the chat settings, and the workspace binding for the
// header entry — and assembles ChatLayout. `/sessions/:id` renders the
// timeline-driven MessageList with
// the injected Markdown renderer and the approval/question resolve
// callbacks (failures surface as error toasts); `/` renders the EmptyState
// welcome (R84). The composer slot carries the real `ChatComposer`
// (F2.10/F2.11/F2.13: chips, @ and / panels, queue strip, blocked states),
// keyed per session so its local chip state follows the route. The header
// row mounts F2.12's SessionControls, F2.14's SessionMenu in the action
// group, and the F2.15 workspace details card in the right column.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import type { BatchAnswerItem, Project, QuestionAnswer, SessionList } from '@infinia/v2-protocol'
import type { ApprovalOption } from '@infinia/v2-client'
import { useDialog, useToast } from '@infinia/v2-ui'

import type { ToolDetailData } from '../activity/types.js'

import { ChatLayout } from '../layout/ChatLayout.js'
import { usePreviewStore } from '../layout/previewStore.js'
import { workspacePanelStore } from '../layout/workspacePanel.js'
import { detailOfStep } from '../activity/outputDetail.js'
import { ChatComposer } from '../composer/ChatComposer.js'
import { BackgroundTasks } from '../header/BackgroundTasks.js'
import { SessionControls } from '../header/SessionControls.js'
import { WorkspaceEntry } from '../header/WorkspaceEntry.js'
import { EmptyState } from '../empty/EmptyState.js'
import { ProjectEmptyState } from '../empty/ProjectEmptyState.js'
import { MessageList } from '../messages/MessageList.js'
import { Markdown } from '../markdown/Markdown.js'
import { SessionMenu } from '../menu/index.js'
import { WorkspacePanel } from '../workspace/index.js'
import { McpAppsProvider } from '../mcp-apps/context.js'
import { resetMcpAppLaunchersForSession, useMcpAppLauncherStore } from '../mcp-apps/launcher.js'
import { usePlatform } from '../../platform/PlatformProvider.js'
import { useApi } from '../session/api.js'
import { NEW_SESSION_DRAFT_ID, useDraftStore } from '../session/draftStore.js'
import { editAndResend } from '../session/editResend.js'
import {
  SESSIONS_QUERY_KEY,
  sessionQueryKey,
  useChatSettingsQuery,
  useSessionActions,
  useSessionQuery,
  useSessionsQuery,
  useWorkspaceQuery,
} from '../session/queries.js'
import { sessionStatusStore, syncStatusesFromSessions, useSessionStatusLookup } from '../session/statusStore.js'
import { useSessionHistory } from '../session/hydrate.js'
import { useNewSessionAction, useHomeSessionBootstrap } from '../session/useNewSession.js'
import { resetSessionView, useSessionView, useSessionViewHydrated } from '../session/viewStore.js'
import {
  noProjectGateStore,
  useNoProjectGate,
  useProjectActions,
  useProjectsQuery,
} from '../../sidebar/projects.js'
import { NewProjectDialog } from '../../sidebar/NewProjectDialog.js'
import { useProjectManagement } from '../../sidebar/useProjectManagement.js'
import { sortByPinnedThenRecency } from '../../sidebar/grouping.js'
import { SessionSidebar } from '../../sidebar/SessionSidebar.js'

export interface ChatPageProps {
  /** The routed session id, or `null` on the new-session page. */
  sessionId: string | null
}

/** Browser download seam (F2.14): hand the text to the host as a Markdown file. */
const downloadText = (filename: string, text: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function ChatPage({ sessionId }: ChatPageProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const dialog = useDialog()
  const toast = useToast()
  const platform = usePlatform()
  const api = useApi()
  const queryClient = useQueryClient()

  const sessionsQuery = useSessionsQuery()
  const sessionQuery = useSessionQuery(sessionId)
  const chatSettingsQuery = useChatSettingsQuery()
  const workspaceQuery = useWorkspaceQuery(sessionId)
  // Card P3 (R111): the project list drives the sidebar; the host-bound
  // root places the legacy sessions (R112).
  const projectsQuery = useProjectsQuery()
  const projectApi = useProjectActions()
  const actions = useSessionActions()
  const statusOf = useSessionStatusLookup()
  const view = useSessionView(sessionId)
  // specs/web/SPEC.md R24: the app-wide pump is live-only; a session opened
  // with an empty view store hydrates once from the per-session log replay.
  // 〔2026-12-13 补 · 代码审查〕: bumped after a truncate-and-resend dropped
  // the view store, so the truncated log replays without a navigation.
  const [historyRevision, setHistoryRevision] = useState(0)
  useSessionHistory(sessionId, historyRevision)

  // S-07 R35 (card R6.7): launcher cards are per-session local state — the
  // previous session's launchers are dropped as soon as the route moves.
  useEffect(() => {
    resetMcpAppLaunchersForSession(sessionId)
  }, [sessionId])
  // A launcher opened on the still-empty session replaces the greeting with
  // the message list, which is where launcher cards are mounted (R35).
  const launchersOpen = useMcpAppLauncherStore((state) => state.launchers.length > 0)

  const sessions = sessionsQuery.data?.items
  const projects = projectsQuery.data?.items ?? []
  const hostRootPath = workspaceQuery.data?.rootPath ?? null

  useEffect(() => {
    if (sessions === undefined) return
    syncStatusesFromSessions(sessions)
  }, [sessions])

  const session = sessionId === null ? null : (sessionQuery.data ?? null)

  // R114 (card P3): the no-project gate — the home bootstrap's create may
  // answer UNPROCESSABLE_NO_PROJECT; the gate shows the 新建一个项目开始
  // empty state and clears as soon as a session is open again.
  const noProject = useNoProjectGate()
  useEffect(() => {
    if (sessionId !== null) noProjectGateStore.setBlocked(false)
  }, [sessionId])

  // R27 reuse-or-create, now the header「⋯」menu's 新对话 item, the
  // Cmd/Ctrl+N shortcut (R104) and the R114 per-project rows: the action
  // resolves the target project itself (R114 default resolution).
  const onNewSession = useNewSessionAction(sessionId)
  // R109 (card U17, user defect「首次进入界面，模型/工作区等均不可操作」):
  // the home route boots into a real empty session via the same R27 action,
  // so the header controls have a session to bind from the first entry —
  // the static entries only outlive a failed create or a list failure.
  useHomeSessionBootstrap(sessionId)

  const onSelect = (selectedId: string): void => {
    if (selectedId !== sessionId) void navigate({ to: '/sessions/$id', params: { id: selectedId } })
  }
  // specs/web/SPEC.md R104 (card U12): removing the ACTIVE session (delete
  // or archive from its row menu) moves the content area to the last
  // remaining session — the list-order first among the survivors (pinned
  // first, then recency, the sidebar's ordering) — or to the new-session
  // empty state when none remains.
  const onRemovedActive = (removedId: string): void => {
    const remaining = sortByPinnedThenRecency(
      (queryClient.getQueryData<SessionList>(SESSIONS_QUERY_KEY)?.items ?? []).filter(
        (candidate) => candidate.id !== removedId,
      ),
    )
    const next = remaining[0]
    if (next !== undefined) void navigate({ to: '/sessions/$id', params: { id: next.id } })
    else void navigate({ to: '/' })
  }

  const onDelete = async (deletedId: string): Promise<void> => {
    const target = sessions?.find((candidate) => candidate.id === deletedId) ?? (session?.id === deletedId ? session : undefined)
    const title = target === undefined || target.title === '' ? t('app.chat.title.new') : target.title
    const confirmed = await dialog.confirm({
      title: t('app.chat.delete.title'),
      message: t('app.chat.delete.message', { title }),
      confirmLabel: t('app.chat.delete.confirm'),
      cancelLabel: t('app.chat.common.cancel'),
      danger: true,
    })
    if (!confirmed) return
    actions.remove(deletedId)
    if (deletedId === sessionId) onRemovedActive(deletedId)
  }

  // Archiving the active session removes it from the content area the same
  // way (R104); archiving a background row stays put.
  const onArchive = (archivedId: string): void => {
    actions.archive(archivedId)
    if (archivedId === sessionId) onRemovedActive(archivedId)
  }

  // ── Card P3 project management (specs/web R113/R117) — see
  // sidebar/useProjectManagement.ts: the R113 dialog state, the post-create
  // session opening, and the R117 copy/rename/delete flows.
  const projectManagement = useProjectManagement({
    api,
    platform,
    projects,
    sessionId,
    sessions,
    projectActions: projectApi,
    onRemovedActive,
  })
  const openNewProject = projectManagement.openNewProject

  // F2.8: the decision goes to POST /approvals/:id; a failure only toasts —
  // the card keeps its pending state and the event stream stays the truth.
  const onResolveApproval = (approvalId: string, decision: ApprovalOption): void => {
    api.approvals.resolveApproval(approvalId, { decision }).catch(() => {
      toast.error(t('app.chat.approval.resolveFailed'))
    })
  }

  // F2.9: same contract for answers via POST /questions/:id.
  const onAnswerQuestion = (questionId: string, answer: QuestionAnswer): Promise<unknown> =>
    api.approvals.answerQuestion(questionId, answer).catch((error: unknown) => {
      toast.error(t('app.chat.question.answerFailed'))
      throw error
    })

  // specs/web/SPEC.md R5: an ask-user group submits in ONE call through
  // POST /questions/batch (S-15 R42); a failure only toasts — the card keeps
  // its state and the event stream stays the truth.
  const onAnswerQuestions = (answers: readonly BatchAnswerItem[]): Promise<unknown> =>
    api.approvals.answerQuestions(answers).catch((error: unknown) => {
      toast.error(t('app.chat.question.answerFailed'))
      throw error
    })

  // F2.13 遗留 edit-and-resend: the editor's confirm posts
  // /messages/:turnId/edit through the client SDK wrapper (收尾卡 item 4);
  // a failure only toasts. The protocol carries no truncation event (the
  // server log simply ends before the rewound frames), so the old fold —
  // which would keep the superseded question and answer on screen — is
  // dropped and the session replays its log from the new start (specs/http
  // S-15 E26/E27, 〔2026-12-13 补 · 代码审查〕). R166 (specs/web, card W-G):
  // the editor's attachment list rides the resend; the reset/replay
  // discipline below stays exactly as it was.
  const [editPendingTurnId, setEditPendingTurnId] = useState<string | null>(null)
  const onEditResend = useCallback(
    (turnId: string, text: string, attachments: readonly string[]): void => {
      if (sessionId === null || editPendingTurnId !== null) return
      setEditPendingTurnId(turnId)
      editAndResend(api, sessionId, turnId, text, attachments)
        .then(() => {
          setEditPendingTurnId(null)
          resetSessionView(sessionId)
          setHistoryRevision((revision) => revision + 1)
          void queryClient.invalidateQueries({ queryKey: sessionQueryKey(sessionId) })
        })
        .catch(() => {
          setEditPendingTurnId(null)
          toast.error(t('app.chat.user.edit.failed'))
        })
    },
    [api, sessionId, editPendingTurnId, queryClient, toast, t],
  )

  // specs/http R43 〔2026-12-13 补 · 代码审查〕: regenerate = rewind the
  // session to the turn's start and re-answer the SAME input. The protocol
  // carries no truncation event and the server log is physically rewound, so
  // the client reset + replay discipline is the edit route's (R140).
  const onRegenerate = useCallback(
    (turnId: string): void => {
      if (sessionId === null || editPendingTurnId !== null) return
      setEditPendingTurnId(turnId)
      api.sessions
        .regenerateTurn(sessionId, turnId)
        .then(() => {
          setEditPendingTurnId(null)
          resetSessionView(sessionId)
          setHistoryRevision((revision) => revision + 1)
          void queryClient.invalidateQueries({ queryKey: sessionQueryKey(sessionId) })
        })
        .catch(() => {
          setEditPendingTurnId(null)
          toast.error(t('app.chat.attach.sendFailed'))
        })
    },
    [api, sessionId, editPendingTurnId, queryClient, toast, t],
  )

  // F2.7 (third walkthrough item 3): the page's default detail loader
  // derives the detail view from the step's completed `output` — the
  // specs/tools/builtin.md convention — instead of the constant "no detail
  // yet" the list used to fall back to.
  const loadDetail = useCallback(
    (callId: string): Promise<ToolDetailData> => {
      const step = view.activity.find((candidate) => candidate.callId === callId)
      return Promise.resolve(step === undefined ? { kind: 'none' } : detailOfStep(step))
    },
    [view],
  )

  // F2.14: a rename or a clear succeeded — the session list and the open
  // session's detail refetch the server truth.
  const onSessionMenuChanged = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
    if (sessionId !== null) void queryClient.invalidateQueries({ queryKey: sessionQueryKey(sessionId) })
  }, [queryClient, sessionId])

  // F2.15 + the F2.7 palette route: the controlled preview path of the
  // workspace panel lives in the shared preview store, so hosts outside the
  // page (the command palette's workspace-file item) can set it and both a
  // mounted page and the next mount follow. A tree click reports through the
  // panel's onOpenFile into the same state, and the search-result route
  // reuses the exact same entry point.
  const previewPath = usePreviewStore((state) => state.previewPath)
  const setPreviewPath = usePreviewStore((state) => state.setPreviewPath)
  const openWorkspaceFile = useCallback((path: string): void => {
    setPreviewPath(path)
    workspacePanelStore.setOpen(true)
  }, [setPreviewPath])

  const title = sessionId === null || session === null || session.title === ''
    ? t('app.chat.title.new')
    : session.title
  const modelLabel = session?.model ?? chatSettingsQuery.data?.defaultModelId ?? null
  const sandbox = session?.sandbox ?? chatSettingsQuery.data?.defaultSandbox ?? null

  // S-07 R24–R30/R35 (card R6.7): the App cards' provider — the api object,
  // the platform port, the session and the composer draft seam.
  const setDraft = useDraftStore((state) => state.setDraft)
  const mcpAppsValue = useMemo(
    () => ({
      sessionId,
      api,
      platform,
      draftKey: sessionId ?? NEW_SESSION_DRAFT_ID,
      setDraft,
      openExternal: (url: string) => platform.openExternal(url),
    }),
    [sessionId, api, platform, setDraft],
  )

  const sidebar = (
    <SessionSidebar
      sessions={sessions ?? []}
      projects={projects}
      hostRootPath={hostRootPath}
      statusOf={statusOf}
      activeSessionId={sessionId}
      onSelect={onSelect}
      onPin={actions.pin}
      onUnpin={actions.unpin}
      onArchive={onArchive}
      onRename={actions.rename}
      onDelete={(deletedId) => void onDelete(deletedId)}
      onNewSessionInProject={(projectId) => onNewSession(projectId ?? undefined)}
      onNewProject={openNewProject}
      onCopyProjectPath={projectManagement.onCopyProjectPath}
      onRenameProject={projectManagement.onRenameProject}
      onDeleteProject={projectManagement.onDeleteProject}
    />
  )

  // R84 as revised by R109 (card U17) and R146 〔2026-12-13 补 · 代码审查〕:
  // the greeting lives wherever the open conversation is still empty — on
  // `/` and inside the empty session it landed in. "Empty" needs the
  // hydration verdict (R146): an untitled session whose replay has not
  // finished may still be holding history, so the greeting must not flash
  // over it — the message area waits for the replay instead.
  const hydrated = useSessionViewHydrated(sessionId)
  const viewEmpty = view.timeline.length === 0 && Object.keys(view.turnStartedAt).length === 0
  const sessionEmpty = session !== null && session.title === '' && hydrated && viewEmpty
  let messages: ReactNode
  if (sessionId === null && noProject) {
    // R114 (card P3): the home bootstrap's create answered
    // UNPROCESSABLE_NO_PROJECT — the 新建一个项目开始 gate replaces the
    // welcome until a project exists (no toast, no retry, E223).
    messages = <ProjectEmptyState onCreateProject={openNewProject} />
  } else if (sessionId === null || (sessionEmpty && !launchersOpen)) {
    // R84: the reference welcome — logo tile + one invitation line.
    messages = <EmptyState />
  } else if (session !== null && session.title === '' && !hydrated && !launchersOpen) {
    // R146 〔2026-12-13 补 · 代码审查〕: an untitled session whose replay has
    // not reached the boundary may still be holding history — render neither
    // greeting nor transcript (nor the transcript's timers) until the
    // hydration verdict lands.
    messages = null
  } else {
    messages = (
      <MessageList
        // R40: a fresh mount per session re-arms the scroll-to-bottom so an
        // already-hydrated session opens at its latest message too.
        key={sessionId}
        view={view}
        renderMarkdown={(text, streaming) => <Markdown text={text} platform={platform} streaming={streaming ?? false} />}
        model={modelLabel ?? undefined}
        sessionId={sessionId}
        onLoadDetail={loadDetail}
        onResolveApproval={onResolveApproval}
        onAnswerQuestion={onAnswerQuestion}
        onAnswerQuestions={onAnswerQuestions}
        onOpenFile={openWorkspaceFile}
        onEditResend={onEditResend}
        onRegenerate={onRegenerate}
        editPendingTurnId={editPendingTurnId}
        onCopyText={(text) => {
          platform.copyText(text)
        }}
      />
    )
  }

  // F2.10/F2.11/F2.13: the real composer container, keyed per session so its
  // chips reset when the route moves between `/` and a session. The blocked
  // hint and the no-model state live inside ChatComposer now.
  const composer = <ChatComposer key={sessionId ?? NEW_SESSION_DRAFT_ID} sessionId={sessionId} />

  // F2.14: the「…」menu rides the header actions while a session is open;
  // the clipboard goes through the injected Platform port.
  const sessionMenu =
    session === null ? undefined : (
      <SessionMenu
        session={session}
        view={view}
        onNewSession={onNewSession}
        copyText={(text) => platform.copyText(text)}
        downloadText={downloadText}
        onChanged={onSessionMenuChanged}
      />
    )

  // F2.15: the right split column. `previewPath` is host-controlled so the
  // panel always shows exactly what openWorkspaceFile asked for; tree clicks
  // come back through onOpenFile into the same entry point. The session id
  // keys the change rows' per-file diff queries (third walkthrough item 1).
  const workspacePanel = (
    <WorkspacePanel
      workspace={workspaceQuery.data ?? null}
      sessionId={sessionId}
      previewPath={previewPath}
      onPreviewPathChange={setPreviewPath}
      onOpenFile={openWorkspaceFile}
    />
  )

  return (
    <>
      <McpAppsProvider value={mcpAppsValue}>
        <ChatLayout
        sessionId={sessionId}
        title={title}
        modelLabel={modelLabel}
        sandbox={sandbox}
        workspaceName={workspaceQuery.data?.name ?? null}
        workspaceEntry={<WorkspaceEntry sessionId={sessionId} />}
        sidebar={sidebar}
        messages={messages}
        composer={composer}
        headerControls={
          sessionId === null ? undefined : (
            // R21 (card W3): the background-task chip rides the controls row;
            // it renders nothing unless a task is running.
            <>
              <BackgroundTasks sessionId={sessionId} />
              <SessionControls sessionId={sessionId} />
            </>
          )
        }
        sessionMenu={sessionMenu}
        workspacePanel={workspacePanel}
        />
      </McpAppsProvider>
      {/* R113 (card P3): the new-project dialog, opened from the sidebar's
          「＋ 新建项目」 and the R114 gate empty state. */}
      <NewProjectDialog
        open={projectManagement.newProjectOpen}
        onOpenChange={projectManagement.setNewProjectOpen}
        onCreated={projectManagement.onProjectCreated}
      />
    </>
  )
}
