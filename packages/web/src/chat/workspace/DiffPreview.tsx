/*
 * The diff preview of one selected change (third walkthrough item 1): a
 * head with the back button and the file path, then the unified diff
 * rendered through ToolDetail's DiffView (add/remove highlighting, the
 * truncation marker when the server paged the diff). The query is keyed per
 * session and path; a failure fires an error toast and renders the inline
 * alert the other panel states use.
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@infinia/v2-ui'

import { ToolDetail } from '../activity/ToolDetail.js'
import { parseDiffLines } from '../activity/diffLines.js'
import type { ToolDetailData } from '../activity/types.js'
import { useWorkspaceDiffQuery } from './queries.js'

export interface DiffPreviewProps {
  /** Current session id; part of the query key (`null` = new-session page). */
  readonly sessionId: string | null | undefined
  /** Root-relative path of the selected change. */
  readonly path: string
  /** Called by the back button; the list owns the selection. */
  readonly onClose: () => void
}

export function DiffPreview({ sessionId, path, onClose }: DiffPreviewProps): ReactNode {
  const { t } = useTranslation()
  const toast = useToast()
  const diff = useWorkspaceDiffQuery(sessionId ?? null, path)

  const failed = diff.isError
  useEffect(() => {
    if (failed) toast.error(t('app.chat.workspace.changes.diffFailed'))
  }, [failed, toast, t])

  let body: ReactNode
  if (diff.isPending) {
    body = (
      <div data-part="diff-loading" role="status" className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--text-3)]">
        {t('app.chat.workspace.changes.diffLoading')}
      </div>
    )
  } else if (diff.isError) {
    body = (
      <div data-part="diff-error" role="alert" className="px-3 py-2 text-[length:var(--fs-13)] text-[color:var(--danger)]">
        {t('app.chat.workspace.changes.diffFailed')}
      </div>
    )
  } else {
    const detail: ToolDetailData = {
      kind: 'file-diff',
      path: diff.data.path,
      lines: parseDiffLines(diff.data.diff),
      ...(diff.data.truncated ? { truncated: true } : {}),
    }
    body = (
      <div data-part="diff-body" className="p-2.5">
        <ToolDetail detail={detail} />
      </div>
    )
  }

  return (
    <div data-part="diff-preview" className="flex min-h-0 flex-1 flex-col">
      <div
        data-part="diff-preview-head"
        className="flex flex-none items-center gap-2 border-b border-[color:var(--border)] px-2.5 py-1.5"
      >
        <button
          type="button"
          data-part="diff-back"
          aria-label={t('app.chat.workspace.changes.diffBack')}
          className="cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-[2px] text-[length:var(--fs-12)] text-[color:var(--text-3)] transition-colors hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
          onClick={onClose}
        >
          ‹
        </button>
        <span
          data-part="diff-preview-path"
          title={path}
          className="min-w-0 flex-1 truncate [font-family:var(--mono)] text-[length:var(--fs-12)] text-[color:var(--text-2)]"
        >
          {path}
        </span>
      </div>
      <div data-part="diff-preview-body" className="min-h-0 flex-1 overflow-auto">
        {body}
      </div>
    </div>
  )
}
