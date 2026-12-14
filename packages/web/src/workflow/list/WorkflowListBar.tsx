// Workflow list bar (F3.1; design wf-list-light.png second column + R1):
// the secondary list beside the content area — name, description (「—」 when
// absent) and the latest-run status dot per row. Rows are filtered by the
// content-area search (R2); the three non-content states (R14) render here.
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Run, Workflow } from '@infinia/v2-protocol'

import { runDotTone, runStatusLabelKey } from './runStatus.js'
import { RunStatusDot } from './RunStatusDot.js'

export interface WorkflowListBarRow {
  workflow: Workflow
  latestRun: Run | undefined
}

export interface WorkflowListBarProps {
  rows: WorkflowListBarRow[]
  loading: boolean
  /** True when the workflows request failed; renders the retry strip. */
  error: boolean
  onRetry(): void
  /** The workflow shown in the content area, if any. */
  activeId: string | null
  /** Content-area search text; rows whose name lacks it are hidden (R2). */
  filter: string
  onSelect(workflowId: string): void
  /** The header 「+」 and the empty-state button. */
  onNew(): void
  /** The row's 编辑 chip (ui-workflow R22); navigates to the editor mode. */
  onEdit?(workflowId: string): void
}

const BAR_CLASS =
  'flex h-full w-[260px] shrink-0 flex-col border-r-[0.5px] border-[color:var(--border)] bg-[color:var(--bg)]'

const TITLE_CLASS = 'text-[length:var(--fs-18)] font-semibold text-[color:var(--text)]'

const NEW_BUTTON_CLASS =
  'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[var(--r-sm)] ' +
  'border border-[color:var(--border-strong)] bg-[color:var(--bg)] text-[length:var(--fs-14)] ' +
  'text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS =
  'flex w-full cursor-pointer items-center gap-2 rounded-[var(--r-md)] border-0 ' +
  'bg-transparent px-2.5 py-2 text-left transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const NAME_CLASS = 'text-[length:var(--fs-14)] font-medium text-[color:var(--text)]'

const SUB_CLASS = 'mt-0.5 text-[length:var(--fs-12)] text-[color:var(--text-3)]'

const ROW_EDIT_CLASS =
  'h-6 shrink-0 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] ' +
  'bg-[color:var(--bg)] px-1.5 text-[length:var(--fs-12)] text-[color:var(--text-2)] ' +
  'transition-colors hover:bg-[color:var(--bg-hover)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

function PlusIcon(): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4">
      <path d="M8 3.5v9M3.5 8h9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

export function WorkflowListBar({
  rows,
  loading,
  error,
  onRetry,
  activeId,
  filter,
  onSelect,
  onNew,
  onEdit,
}: WorkflowListBarProps): ReactNode {
  const { t } = useTranslation()
  const needle = filter.trim().toLowerCase()
  const visible =
    needle === '' ? rows : rows.filter((row) => row.workflow.name.toLowerCase().includes(needle))

  return (
    <nav
      data-part="workflow-list-bar"
      aria-label={t('app.workflow.list.aria')}
      className={BAR_CLASS}
    >
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <h1 className={`flex-1 pl-1 ${TITLE_CLASS}`}>{t('page.workflows.title')}</h1>
        <button
          type="button"
          data-part="workflow-list-new"
          aria-label={t('app.workflow.list.new')}
          title={t('app.workflow.list.new')}
          onClick={onNew}
          className={NEW_BUTTON_CLASS}
        >
          <PlusIcon />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {error ? (
          <div
            data-part="workflow-list-error"
            className="mx-1 mt-2 rounded-[var(--r-md)] border border-[color:var(--danger)] bg-[color:var(--danger-soft)] px-2.5 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]"
          >
            {t('app.workflow.list.error')}
            <button
              type="button"
              data-part="workflow-list-retry"
              onClick={onRetry}
              className="mt-1.5 block h-6 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2 text-[length:var(--fs-12)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
            >
              {t('app.workflow.list.retry')}
            </button>
          </div>
        ) : loading ? (
          <p data-part="workflow-list-loading" className="px-2 py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
            {t('app.workflow.list.loading')}
          </p>
        ) : visible.length === 0 ? (
          rows.length === 0 ? (
            <div data-part="workflow-list-empty" className="px-2 py-4 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
              <p>{t('app.workflow.list.empty')}</p>
              <button
                type="button"
                data-part="workflow-list-empty-new"
                onClick={onNew}
                className="mt-2 h-7 cursor-pointer rounded-[var(--r-sm)] border border-[color:var(--border-strong)] bg-[color:var(--bg)] px-2.5 text-[length:var(--fs-13)] text-[color:var(--text)] hover:bg-[color:var(--bg-hover)]"
              >
                {t('app.workflow.list.new')}
              </button>
            </div>
          ) : (
            <p data-part="workflow-list-nomatch" className="px-2 py-3 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
              {t('app.workflow.list.noMatch')}
            </p>
          )
        ) : (
          <ul className="flex flex-col gap-0.5">
            {visible.map((row) => {
              const status = row.latestRun?.status
              return (
                <li key={row.workflow.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    data-part="workflow-row"
                    data-workflow-id={row.workflow.id}
                    data-active={activeId === row.workflow.id ? 'true' : 'false'}
                    aria-current={activeId === row.workflow.id ? 'true' : undefined}
                    onClick={() => {
                      onSelect(row.workflow.id)
                    }}
                    className={ROW_CLASS + (activeId === row.workflow.id ? ' bg-[color:var(--bg-subtle)]' : '')}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${NAME_CLASS}`}>{row.workflow.name}</span>
                      <span className={`block truncate ${SUB_CLASS}`}>
                        {row.workflow.description === undefined || row.workflow.description === ''
                          ? t('app.workflow.list.noDescription')
                          : row.workflow.description}
                      </span>
                    </span>
                    <RunStatusDot tone={runDotTone(status)} label={t(runStatusLabelKey(status))} />
                  </button>
                  {onEdit !== undefined ? (
                    <button
                      type="button"
                      data-part="workflow-row-edit"
                      data-workflow-id={row.workflow.id}
                      onClick={() => {
                        onEdit(row.workflow.id)
                      }}
                      className={ROW_EDIT_CLASS}
                    >
                      {t('app.workflow.run.edit')}
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </nav>
  )
}
