/*
 * The background-task indicator chip (specs/web R21, card W3): a pill in the
 * chat header beside the session controls that exists only while at least
 * one of the session's background commands is running — "{{n}} 个后台任务"
 * with a pulsing dot — and opens the task panel on click. The list query
 * polls every 3 s while anything runs and stops once everything settled
 * (React Query `refetchInterval`); with nothing running the chip (and the
 * polling) disappear entirely. Presentation follows the header pill row
 * (PlanToggle et al.); the popover grammar comes from the Cherry Studio
 * tool-activity rows (AGPL-3.0, read-only design reference; no code copied).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { BackgroundTaskPanel } from '../tasks/BackgroundTaskPanel.js'
import { useTasksQuery } from '../tasks/queries.js'

export interface BackgroundTasksProps {
  sessionId: string
}

export function BackgroundTasks({ sessionId }: BackgroundTasksProps): ReactNode {
  const { t } = useTranslation()
  const tasksQuery = useTasksQuery(sessionId)
  const [open, setOpen] = useState(false)
  const items = tasksQuery.data?.items ?? []
  const running = items.filter((task) => task.status === 'running').length

  // R21: with nothing running there is no chip and no polling — except while
  // the panel is open, where the chip stays as the panel's anchor until the
  // user closes it (stopping the last task must not slam the panel shut).
  if (running === 0 && !open) return null

  return (
    <div data-slot="background-tasks" className="relative">
      <button
        type="button"
        data-part="tasks-chip"
        data-count={running}
        aria-label={t('app.chat.tasks.chip', { n: running })}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
        }}
        className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--r-sm)] border border-[color:var(--accent)] bg-[color:var(--accent-soft)] px-2.5 text-[length:var(--fs-13)] font-medium text-[color:var(--text)] transition-colors focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          data-part="tasks-chip-dot"
          className="h-1.5 w-1.5 rounded-full bg-[color:var(--accent)] animate-pulse"
        />
        <span data-part="tasks-chip-label">{t('app.chat.tasks.chip', { n: running })}</span>
      </button>
      {open ? <BackgroundTaskPanel sessionId={sessionId} items={items} /> : null}
    </div>
  )
}
