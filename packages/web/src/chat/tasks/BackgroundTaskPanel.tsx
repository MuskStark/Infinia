/*
 * The background-task panel (specs/web R22, card W3): a small popover under
 * the header chip listing the session's task records newest-first. Each row
 * mirrors the operation-ledger row grammar (status dot first, monospace
 * target, state on the right) with the task's own facts: command, status,
 * exit code, the tail-output toggle and the running-only Stop. The panel
 * structure follows the Cherry Studio tool-activity rows (components/chat/
 * messages/tools/, AGPL-3.0, read-only design reference; no code copied).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BackgroundTask, BackgroundTaskStatus } from '@infinia/v2-protocol'

import { TASK_OUTPUT_WINDOW_BYTES, useStopTask, useTaskOutputQuery } from './queries.js'

export interface BackgroundTaskPanelProps {
  sessionId: string
  /** The records newest-first, straight from the list query. */
  items: readonly BackgroundTask[]
}

/** Dot colour per record status (running pulses, like the ledger rows). */
const STATUS_DOT: Record<BackgroundTaskStatus, string> = {
  running: 'bg-[color:var(--accent)] animate-pulse',
  completed: 'bg-[color:var(--success)]',
  failed: 'bg-[color:var(--danger)]',
  cancelled: 'bg-[color:var(--text-3)]',
}

type StatusKey =
  | 'app.chat.tasks.status.running'
  | 'app.chat.tasks.status.completed'
  | 'app.chat.tasks.status.failed'
  | 'app.chat.tasks.status.cancelled'

const STATUS_KEY: Record<BackgroundTaskStatus, StatusKey> = {
  running: 'app.chat.tasks.status.running',
  completed: 'app.chat.tasks.status.completed',
  failed: 'app.chat.tasks.status.failed',
  cancelled: 'app.chat.tasks.status.cancelled',
}

const TOGGLE_CLASS =
  'cursor-pointer rounded-[6px] border border-[color:var(--border)] bg-[color:var(--bg)] px-2 py-[1px] ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

interface TaskRowProps {
  readonly task: BackgroundTask
  readonly sessionId: string
}

function TaskRow({ task, sessionId }: TaskRowProps): ReactNode {
  const { t } = useTranslation()
  const stop = useStopTask(sessionId)
  const [showOutput, setShowOutput] = useState(false)
  const output = useTaskOutputQuery(sessionId, task.taskId, showOutput)

  return (
    <div
      data-part="task-row"
      data-task-id={task.taskId}
      data-status={task.status}
      className="border-t border-[color:var(--border)] px-3 py-2 first:border-t-0"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          data-part="task-status-dot"
          data-status={task.status}
          role="img"
          aria-label={t(STATUS_KEY[task.status])}
          className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[task.status]}`}
        />
        <code
          data-part="task-command"
          title={task.command}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text)]"
        >
          {task.command}
        </code>
        <span className="shrink-0 whitespace-nowrap text-[length:var(--fs-12)] text-[color:var(--text-2)]">
          {t(STATUS_KEY[task.status])}
        </span>
        {task.exitCode !== undefined ? (
          <span
            data-part="task-exit"
            title={t('app.chat.tasks.exitCode', { code: task.exitCode })}
            className="shrink-0 whitespace-nowrap [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-3)]"
          >
            {t('app.chat.tasks.exitCode', { code: task.exitCode })}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          data-part="task-output-toggle"
          aria-expanded={showOutput}
          onClick={() => {
            setShowOutput(!showOutput)
          }}
          className={TOGGLE_CLASS}
        >
          {showOutput ? t('app.chat.tasks.hideOutput') : t('app.chat.tasks.viewOutput')}
        </button>
        {task.status === 'running' ? (
          <button
            type="button"
            data-part="task-stop"
            onClick={() => {
              stop(task.taskId)
            }}
            className={`${TOGGLE_CLASS} text-[color:var(--danger)] hover:text-[color:var(--danger)]`}
          >
            {t('app.chat.tasks.stop')}
          </button>
        ) : null}
      </div>
      {showOutput ? (
        <pre
          data-part="task-output"
          className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[6px] bg-[color:var(--bg-subtle)] p-2 [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
        >
          {output.isPending
            ? t('app.chat.tasks.output.loading')
            : output.isError
              ? t('app.chat.tasks.output.loadFailed')
              : (output.data?.text ?? '')}
        </pre>
      ) : null}
    </div>
  )
}

/** The panel body; the chip owns the open state and the anchor position. */
export function BackgroundTaskPanel({ sessionId, items }: BackgroundTaskPanelProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      role="region"
      aria-label={t('app.chat.tasks.panel')}
      data-part="tasks-panel"
      className="absolute right-0 top-[calc(100%+6px)] z-40 max-h-[320px] w-[min(420px,80vw)] overflow-y-auto rounded-[var(--r-md)] border border-[color:var(--border)] bg-[color:var(--bg)] shadow-[var(--shadow-md)]"
    >
      <div className="flex items-center gap-2 border-b border-[color:var(--border)] px-3 py-2 text-[length:var(--fs-12)] text-[color:var(--text-2)]">
        {/* R22: the window cap is part of the contract, so it names itself. */}
        <span className="flex-1">{t('app.chat.tasks.panel')}</span>
        <span className="text-[color:var(--text-3)]">{t('app.chat.tasks.outputHint', { n: TASK_OUTPUT_WINDOW_BYTES })}</span>
      </div>
      {items.length === 0 ? (
        <div data-part="tasks-empty" className="px-3 py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
          {t('app.chat.tasks.empty')}
        </div>
      ) : (
        items.map((task) => <TaskRow key={task.taskId} task={task} sessionId={sessionId} />)
      )}
    </div>
  )
}
