/*
 * The R114 no-project empty state (specs/web R114/E223, card P3): shown in
 * the content area while the no-project gate is set — the home bootstrap's
 * POST /sessions answered UNPROCESSABLE_NO_PROJECT, so there is nothing to
 * open until a project exists. One invitation line + one「新建项目」button
 * that opens the R113 new-project dialog (the host injects the callback).
 * No toast, no retry: the gate clears when a session opens.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { AppLogo } from '../../app/AppLogo.js'

export interface ProjectEmptyStateProps {
  /** Opens the R113 new-project dialog. */
  onCreateProject: () => void
}

export function ProjectEmptyState({ onCreateProject }: ProjectEmptyStateProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="project-empty-state"
      className="flex h-full w-full flex-col items-center justify-center gap-4 px-6 pb-[120px] text-center"
    >
      <div
        aria-hidden="true"
        className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-[16px] bg-[color:var(--accent-soft)]"
      >
        <AppLogo className="h-8 w-8" />
      </div>
      <h2 className="m-0 text-[length:var(--fs-18)] font-medium text-[color:var(--text)]">
        {t('app.chat.empty.noProject')}
      </h2>
      <button
        type="button"
        data-part="project-empty-state-create"
        onClick={onCreateProject}
        className="flex h-8 cursor-pointer items-center gap-1 rounded-[var(--r-sm)] border-0 bg-[color:var(--accent)] px-3 text-[length:var(--fs-13)] text-[color:var(--text-on-accent)] transition-colors hover:opacity-90 focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        {t('app.chat.empty.noProjectAction')}
      </button>
    </div>
  )
}
