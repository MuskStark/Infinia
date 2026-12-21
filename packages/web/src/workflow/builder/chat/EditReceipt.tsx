/*
 * The edit receipt (ui-workflow R30〔2026-12-21 重写〕): one line per AI edit
 * that landed on the canvas — a check mark, the server's counts
 * (「+n / −m / ~k 个节点 · +a / −b 条连线」) and the edit's summary. It is a
 * button: pressing it centres the canvas on the first node the edit touched
 * (the accent ring shows which). With no surviving node (a pure removal) it
 * is a plain row.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { AssistEdit } from './useAssistTurn.js'

const BUTTON_CLASS =
  'flex max-w-full cursor-pointer items-start gap-1.5 rounded-[var(--r-sm)] border-0 bg-transparent px-1.5 py-1 ' +
  'text-left text-[length:var(--fs-12)] text-[color:var(--text-2)] hover:bg-[color:var(--bg-hover)] ' +
  'focus-visible:shadow-[var(--focus)] focus-visible:outline-none'

const ROW_CLASS =
  'flex max-w-full items-start gap-1.5 px-1.5 py-1 text-[length:var(--fs-12)] text-[color:var(--text-2)]'

export function EditReceipt({
  edit,
  onLocate,
}: {
  edit: AssistEdit
  /** Centres the canvas on the node; absent or a missing id makes a plain row. */
  onLocate?(nodeId: string): void
}): ReactNode {
  const { t } = useTranslation()
  const target = edit.changedNodeIds[0]
  const counts = t('app.workflow.builder.chat.edit.badge', {
    addedNodes: edit.receipt.addedNodes,
    removedNodes: edit.receipt.removedNodes,
    updatedNodes: edit.receipt.updatedNodes,
    addedEdges: edit.receipt.addedEdges,
    removedEdges: edit.receipt.removedEdges,
  })
  const locate = onLocate !== undefined && target !== undefined ? () => onLocate(target) : undefined
  return (
    <div
      data-part="chat-edit"
      role={locate === undefined ? undefined : 'group'}
      className={locate === undefined ? ROW_CLASS : BUTTON_CLASS}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 h-3.5 w-3.5 flex-none text-[color:var(--success)]">
        <path d="m3.5 8.5 3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="min-w-0 break-words">
        <span data-part="chat-edit-summary" className="text-[color:var(--text)]">
          {edit.summary}
        </span>
        <span data-part="chat-edit-counts" className="text-[color:var(--text-3)]">
          {' '}
          {counts}
        </span>
      </span>
      {locate === undefined ? null : (
        <button
          type="button"
          data-part="chat-edit-locate"
          aria-label={t('app.workflow.builder.chat.edit.locate')}
          title={t('app.workflow.builder.chat.edit.locate')}
          onClick={locate}
          className="mt-0.5 grid h-5 w-5 shrink-0 cursor-pointer place-items-center rounded-[var(--r-sm)] border-0 bg-transparent text-[color:var(--text-3)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text)] focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-3.5 w-3.5">
            <path
              d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
    </div>
  )
}
