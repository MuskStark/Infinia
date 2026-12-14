/*
 * Project management for the chat page (specs/web R113/R117, card P3): the
 * new-project dialog state (opened from the sidebar's「＋ 新建项目」and the
 * R114 gate empty state), the post-create session opening, the copy/rename
 * handlers and the R117 delete flow with the 409 PROJECT_NOT_EMPTY cascade
 * offer. Extracted from ChatPage.tsx for the file-size rule; ChatPage wires
 * these into SessionSidebar and renders NewProjectDialog.
 */
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiError, type Api, type Platform } from '@infinia/v2-client'
import type { Project, Session } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import type { ProjectActions } from './projects.js'
import { SESSIONS_QUERY_KEY, sessionQueryKey } from '../chat/session/queries.js'

export interface ProjectManagement {
  /** R113 dialog visibility (ChatPage renders NewProjectDialog). */
  newProjectOpen: boolean
  setNewProjectOpen: (open: boolean) => void
  openNewProject: () => void
  /** R113 tail: after POST /projects succeeds, open an empty session inside. */
  onProjectCreated: (created: Project) => void
  onCopyProjectPath: (projectId: string) => void
  onRenameProject: (projectId: string) => void
  onDeleteProject: (projectId: string) => void
}

export function useProjectManagement(options: {
  api: Api
  platform: Platform
  projects: Project[]
  /** The open session id and the cached list — placement for the R104 fallback. */
  sessionId: string | null
  sessions: Session[] | undefined
  projectActions: ProjectActions
  /** R104 fallback after removing the open session's project. */
  onRemovedActive: (removedId: string) => void
}): ProjectManagement {
  const { api, platform, projects, sessionId, sessions, projectActions, onRemovedActive } = options
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const dialog = useDialog()
  const toast = useToast()
  const { t } = useTranslation()

  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const openNewProject = (): void => {
    setNewProjectOpen(true)
  }

  // R113 tail: after POST /projects succeeds, a new empty session is created
  // inside the project and opened.
  const onProjectCreated = (created: Project): void => {
    setNewProjectOpen(false)
    api.sessions
      .createSession({ projectId: created.id })
      .then((createdSession) => {
        queryClient.setQueryData(sessionQueryKey(createdSession.id), createdSession)
        void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY })
        void navigate({ to: '/sessions/$id', params: { id: createdSession.id } })
      })
      .catch(() => {
        toast.error(t('app.chat.attach.createFailed'))
      })
  }

  // R117: 复制目录路径 through the injected platform clipboard.
  const onCopyProjectPath = (projectId: string): void => {
    const project = projects.find((candidate) => candidate.id === projectId)
    if (project === undefined) return
    platform.copyText(project.directory).then(
      () => {
        toast.success(t('app.sidebar.project.copyPath.copied'))
      },
      () => {
        toast.error(t('app.sidebar.project.copyPath.failed'))
      },
    )
  }

  // R117: 重命名 via a small prompt dialog → PATCH {name}.
  const onRenameProject = (projectId: string): void => {
    const project = projects.find((candidate) => candidate.id === projectId)
    if (project === undefined) return
    void dialog
      .prompt({
        title: t('app.sidebar.project.rename.title'),
        message: t('app.sidebar.project.rename.message'),
        defaultValue: project.name,
        confirmLabel: t('app.sidebar.project.menu.rename'),
        cancelLabel: t('app.chat.common.cancel'),
      })
      .then((value) => {
        const trimmed = value?.trim() ?? ''
        if (trimmed === '' || trimmed === project.name) return
        projectActions.renameProject(projectId, trimmed).catch(() => {
          toast.error(t('app.sidebar.project.rename.failed'))
        })
      })
  }

  // R117: 删除 — the confirm dialog states the conversations are deleted
  // permanently and disk files are untouched; a 409 PROJECT_NOT_EMPTY offers
  // the cascade retry (deleteSessions=true). Removing the project of the
  // OPEN session falls back per R104 (onRemovedActive).
  const onDeleteProject = (projectId: string): void => {
    const project = projects.find((candidate) => candidate.id === projectId)
    if (project === undefined) return
    void dialog
      .confirm({
        title: t('app.sidebar.project.delete.title'),
        message: t('app.sidebar.project.delete.message', { name: project.name }),
        confirmLabel: t('app.sidebar.project.delete.confirm'),
        cancelLabel: t('app.chat.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (!confirmed) return
        const openIsInProject =
          sessionId !== null &&
          sessions?.some((candidate) => candidate.id === sessionId && candidate.projectId === projectId) === true
        const removeCascade = (deleteSessions: boolean): Promise<void> =>
          projectActions.removeProject(projectId, { deleteSessions })
        const afterRemove = (): void => {
          if (openIsInProject && sessionId !== null) onRemovedActive(sessionId)
        }
        removeCascade(false)
          .then(afterRemove)
          .catch((error: unknown) => {
            if (!(error instanceof ApiError && error.code === 'PROJECT_NOT_EMPTY')) {
              toast.error(t('app.sidebar.project.delete.failed'))
              return
            }
            void dialog
              .confirm({
                title: t('app.sidebar.project.delete.notEmpty.title'),
                message: t('app.sidebar.project.delete.notEmpty.message'),
                confirmLabel: t('app.sidebar.project.delete.notEmpty.confirm'),
                cancelLabel: t('app.chat.common.cancel'),
                danger: true,
              })
              .then((cascade) => {
                if (!cascade) return
                removeCascade(true)
                  .then(afterRemove)
                  .catch(() => {
                    toast.error(t('app.sidebar.project.delete.failed'))
                  })
              })
          })
      })
  }

  return {
    newProjectOpen,
    setNewProjectOpen,
    openNewProject,
    onProjectCreated,
    onCopyProjectPath,
    onRenameProject,
    onDeleteProject,
  }
}
