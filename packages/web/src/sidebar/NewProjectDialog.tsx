/*
 * The R113 new-project dialog (specs/web R113, card P3; opened from the
 * sidebar's「＋ 新建项目」and the R114 gate empty state): a directory is
 * required — on the desktop a「选择目录」button rides the existing
 * `pickDirectory` platform capability (the Data settings page's「更改」),
 * in a plain browser the directory is typed as an absolute path. The name
 * is optional and its placeholder tracks the directory basename (the server
 * default). Errors surface as toasts carrying the server's message
 * (PROJECT_DIRECTORY_INVALID / PROJECT_DIRECTORY_DUPLICATE); success hands
 * the created Project to `onCreated` (the host then opens a session in it).
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from '@infinia/v2-ui'
import type { ApiError } from '@infinia/v2-client'
import type { Project } from '@infinia/v2-protocol'

import { useApi } from '../chat/session/api.js'
import { useOptionalPlatform } from '../platform/PlatformProvider.js'
import { directoryBasename } from './projects.js'

export interface NewProjectDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called once with the created Project; the host closes the dialog. */
  onCreated: (project: Project) => void
}

const LABEL_CLASS = 'text-[length:var(--fs-12)] text-[color:var(--text-2)]'
const INPUT_CLASS =
  'h-8 w-full rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-2 ' +
  'text-[length:var(--fs-13)] text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

export const NEW_PROJECT_DIRECTORY_PLACEHOLDER = '/绝对路径/到/文件夹'

export function NewProjectDialog({ open, onOpenChange, onCreated }: NewProjectDialogProps): ReactNode {
  const { t } = useTranslation()
  const api = useApi()
  const toast = useToast()
  const platform = useOptionalPlatform()
  const desktop = platform.capabilities().desktop

  const [directory, setDirectory] = useState('')
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // Reopening starts from a clean form (a previous duplicate error stays a toast).
  useEffect(() => {
    if (open) {
      setDirectory('')
      setName('')
      setSubmitting(false)
    }
  }, [open])

  const pickDirectory = (): void => {
    void platform.pickDirectory().then((picked) => {
      if (picked !== null) setDirectory(picked)
    })
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const trimmedDirectory = directory.trim()
    const trimmedName = name.trim()
    if (trimmedDirectory === '' || submitting) return
    setSubmitting(true)
    api.projects
      .createProject(trimmedName === '' ? { directory: trimmedDirectory } : { directory: trimmedDirectory, name: trimmedName })
      .then((created) => {
        onCreated(created)
      })
      .catch((error: unknown) => {
        setSubmitting(false)
        // R113: both domain errors show the server's message verbatim.
        if (error instanceof Error && 'code' in error) {
          const apiError = error as ApiError
          if (apiError.code === 'PROJECT_DIRECTORY_INVALID' || apiError.code === 'PROJECT_DIRECTORY_DUPLICATE') {
            toast.error(apiError.message)
            return
          }
        }
        toast.error(t('app.sidebar.project.dialog.createFailed'))
      })
  }

  if (!open) return null

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[420px]" data-part="new-project-dialog">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('app.sidebar.project.dialog.title')}</DialogTitle>
          </DialogHeader>
          <div className="mt-1 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <span className={LABEL_CLASS}>{t('app.sidebar.project.dialog.directory')}</span>
              <div className="flex items-center gap-1.5">
                <input
                  aria-label={t('app.sidebar.project.dialog.directory')}
                  data-part="new-project-directory"
                  value={directory}
                  onChange={(event) => setDirectory(event.target.value)}
                  placeholder={NEW_PROJECT_DIRECTORY_PLACEHOLDER}
                  className={`${INPUT_CLASS} min-w-0 flex-1`}
                />
                {desktop ? (
                  <Button type="button" variant="outline" size="sm" onClick={pickDirectory} className="shrink-0">
                    {t('app.sidebar.project.dialog.pick')}
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className={LABEL_CLASS}>{t('app.sidebar.project.dialog.name')}</span>
              <input
                aria-label={t('app.sidebar.project.dialog.name')}
                data-part="new-project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={directoryBasename(directory.trim())}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              {t('app.chat.common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={directory.trim() === '' || submitting}>
              {t('app.sidebar.project.dialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
