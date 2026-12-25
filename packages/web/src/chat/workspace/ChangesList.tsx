/*
 * The 变更 tab (card F2.15 + third walkthrough item 1): the workspace
 * changes eligible for revert (R18), one card per file with its accumulated
 * +added / -removed line counts, a per-file revert, a header with refresh
 * and 全部回滚, an empty state, and the truncated hint when the server paged
 * the list. Every revert goes through a danger confirm first; a failed
 * revert surfaces as a toast, and success re-renders from the invalidated
 * change query.
 *
 * Clicking a row (a real button, keyboard reachable) opens that file's diff
 * in the panel's preview area (DiffPreview); the selection clears by itself
 * once a revert removes the file from the list, and the back button returns
 * to the list.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileChange } from '@infinia/v2-protocol'
import { useDialog, useToast } from '@infinia/v2-ui'

import { DiffPreview } from './DiffPreview.js'
import { useWorkspaceChangesQuery, useWorkspaceRevert } from './queries.js'

const HEADER_BUTTON_CLASS =
  'cursor-pointer rounded-[6px] border border-[color:var(--border)] bg-[color:var(--bg)] px-2 py-[2px] ' +
  'text-[length:var(--fs-12)] text-[color:var(--text-2)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_BUTTON_CLASS =
  'cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-[2px] text-[length:var(--fs-12)] ' +
  'text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const OPEN_BUTTON_CLASS =
  'flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[5px] border-0 bg-transparent px-1 py-[2px] ' +
  'text-left text-[length:var(--fs-13)] transition-colors hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const STATUS_TONE: Record<FileChange['status'], string> = {
  added: 'text-[color:var(--success)]',
  modified: 'text-[color:var(--accent)]',
  removed: 'text-[color:var(--danger)]',
}

const STATUS_KEY = {
  added: 'app.chat.workspace.changes.status.added',
  modified: 'app.chat.workspace.changes.status.modified',
  removed: 'app.chat.workspace.changes.status.removed',
} as const

function ChangeCard({
  change,
  selected,
  onOpen,
  onRevert,
}: {
  change: FileChange
  selected: boolean
  onOpen(path: string): void
  onRevert(change: FileChange): void
}): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="change-card"
      data-path={change.path}
      className="mb-2 overflow-hidden rounded-[10px] border border-[color:var(--border)] bg-[color:var(--bg)]"
    >
      <div className="flex items-center gap-1 px-2.5 py-2 text-[length:var(--fs-13)]">
        <button
          type="button"
          data-part="change-open"
          data-path={change.path}
          aria-label={t('app.chat.workspace.changes.openDiff', { path: change.path })}
          aria-pressed={selected}
          className={OPEN_BUTTON_CLASS}
          onClick={() => onOpen(change.path)}
        >
          <span data-part="change-status" data-status={change.status} className={`flex-none ${STATUS_TONE[change.status]}`}>
            {t(STATUS_KEY[change.status])}
          </span>
          <span data-part="change-path" title={change.path} className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)]">
            {change.path}
          </span>
          <span data-part="change-counts" className="flex-none [font-family:var(--mono)] text-[length:var(--fs-12)]">
            <span className="text-[color:var(--success)]">+{change.additions}</span>{' '}
            <span className="text-[color:var(--danger)]">-{change.deletions}</span>
          </span>
        </button>
        <span className="flex flex-none gap-0.5">
          <button
            type="button"
            data-part="change-revert"
            aria-label={t('app.chat.workspace.changes.revertOne', { path: change.path })}
            className={ROW_BUTTON_CLASS}
            onClick={() => onRevert(change)}
          >
            {t('app.chat.workspace.changes.revert')}
          </button>
        </span>
      </div>
    </div>
  )
}

export interface ChangesListProps {
  /**
   * Current session id — part of the per-file diff query key. Optional so
   * bare previews render; `null`/`undefined` keys the diff session-less.
   */
  readonly sessionId?: string | null | undefined
}

export function ChangesList({ sessionId }: ChangesListProps): ReactNode {
  const { t } = useTranslation()
  const dialog = useDialog()
  const toast = useToast()
  const changes = useWorkspaceChangesQuery()
  const revert = useWorkspaceRevert()
  const [selectedPath, setSelectedPath] = useState<string | null>(null)

  const runRevert = (variables: { path?: string }): void => {
    revert.mutate(variables, {
      onError: () => toast.error(t('app.chat.workspace.changes.revertFailed')),
    })
  }

  const revertOne = (change: FileChange): void => {
    void dialog
      .confirm({
        title: t('app.chat.workspace.changes.revertOne.title'),
        message: t('app.chat.workspace.changes.revertOne.message', { path: change.path }),
        confirmLabel: t('app.chat.workspace.changes.confirm'),
        cancelLabel: t('app.chat.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (confirmed) runRevert({ path: change.path })
      })
  }

  const revertAll = (): void => {
    const items = changes.data?.items ?? []
    void dialog
      .confirm({
        title: t('app.chat.workspace.changes.revertAll.title'),
        // A paged list undercounts: the revert still restores every tracked file.
        message:
          changes.data?.nextCursor !== null
            ? t('app.chat.workspace.changes.revertAll.messageAll')
            : t('app.chat.workspace.changes.revertAll.message', { n: items.length }),
        confirmLabel: t('app.chat.workspace.changes.confirm'),
        cancelLabel: t('app.chat.common.cancel'),
        danger: true,
      })
      .then((confirmed) => {
        if (confirmed) runRevert({})
      })
  }

  // The preview follows the list's truth: once a revert (or a server-side
  // change) drops the selected path from the list, the diff preview clears
  // without extra bookkeeping.
  const items = changes.data?.items ?? []
  const selected =
    selectedPath !== null && items.some((change) => change.path === selectedPath) ? selectedPath : null

  return (
    <div data-part="changes-list" className="flex min-h-0 flex-1 flex-col text-[length:var(--fs-13)]">
      <div data-part="changes-header" className="mb-2 flex items-center gap-2">
        <span className="flex-1 text-[color:var(--text-2)]">{t('app.chat.workspace.changes.title')}</span>
        <button
          type="button"
          data-part="changes-refresh"
          aria-label={t('app.chat.workspace.changes.refresh')}
          className={HEADER_BUTTON_CLASS}
          onClick={() => void changes.refetch()}
        >
          {t('app.chat.workspace.changes.refresh')}
        </button>
        <button
          type="button"
          data-part="changes-revert-all"
          className={HEADER_BUTTON_CLASS}
          disabled={revert.isPending}
          onClick={revertAll}
        >
          {t('app.chat.workspace.changes.revertAll')}
        </button>
      </div>

      {selected !== null ? (
        <DiffPreview sessionId={sessionId} path={selected} onClose={() => setSelectedPath(null)} />
      ) : changes.isPending ? (
        <div data-part="changes-loading" role="status" className="px-2 py-1 text-[color:var(--text-3)]">
          {t('app.chat.workspace.changes.loading')}
        </div>
      ) : changes.isError ? (
        <div data-part="changes-error" role="alert" className="px-2 py-1 text-[color:var(--danger)]">
          {t('app.chat.workspace.changes.loadFailed')}
        </div>
      ) : items.length === 0 ? (
        <div
          data-part="changes-empty"
          className="px-2 py-6 text-center text-[color:var(--text-3)]"
        >
          {t('app.chat.workspace.changes.empty')}
        </div>
      ) : (
        <>
          {items.map((change) => (
            <ChangeCard
              key={change.path}
              change={change}
              selected={change.path === selectedPath}
              onOpen={setSelectedPath}
              onRevert={revertOne}
            />
          ))}
          {changes.data.nextCursor !== null ? (
            <div data-part="changes-truncated" className="px-2 py-1 text-[length:var(--fs-12)] text-[color:var(--text-3)]">
              {t('app.chat.workspace.changes.truncated')}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
