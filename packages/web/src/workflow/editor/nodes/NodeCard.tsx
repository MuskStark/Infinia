/*
 * Node card chrome (card W4, ui-workflow R16): the 240px card every canvas
 * node renders — rounded 12px, 0.5px border, `--bg` base, `--shadow-sm`,
 * selected border `--accent`. The title row is the 11px kind label (accent
 * colored on `start`) plus the node id; the body is the W3 `nodeSummary`
 * projection. A validation error count draws the red ring and the count
 * badge top-right (R19). Handles are passed as children by each kind
 * component (a note has none).
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { NodeKind } from '../../canvas/operations.js'

/** The i18n key of one node kind's 11px title label (R16). */
export function kindLabelKey(kind: NodeKind): string {
  return `app.workflow.editor.kind.${kind}`
}

export interface NodeCardProps {
  kind: NodeKind
  nodeId: string
  /** Body content from `nodeSummary` (already kind-shaped). */
  body: ReactNode
  /** Number of validation issues naming this node (R19 ring + badge). */
  errorCount: number
  selected: boolean
  children?: ReactNode
}

const CARD_CLASS =
  'relative w-[240px] rounded-xl border-[0.5px] bg-[color:var(--bg)] px-3 py-2 ' +
  'shadow-[var(--shadow-sm)]'

const TITLE_CLASS = 'text-[11px] leading-4'

const ID_CLASS =
  'ml-auto min-w-0 truncate font-[family-name:var(--mono)] text-[11px] leading-4 text-[color:var(--text-3)]'

const BADGE_CLASS =
  'absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-full px-1 ' +
  'bg-[color:var(--danger)] text-[11px] font-semibold text-[color:var(--text-on-accent)]'

export function NodeCard({ kind, nodeId, body, errorCount, selected, children }: NodeCardProps): ReactNode {
  const { t } = useTranslation()
  return (
    <div
      data-part="editor-node-card"
      data-node-id={nodeId}
      data-error-count={errorCount}
      className={
        CARD_CLASS +
        (selected
          ? ' border-[color:var(--accent)]'
          : ' border-[color:var(--border)]') +
        (kind === 'note' ? ' bg-[color:var(--accent-soft)]' : '')
      }
      style={errorCount > 0 ? { boxShadow: '0 0 0 2px var(--danger)' } : undefined}
    >
      {errorCount > 0 ? (
        <span data-part="editor-node-error-badge" className={BADGE_CLASS}>
          {errorCount}
        </span>
      ) : null}
      <div className="flex items-center gap-2">
        <span
          data-part="editor-node-kind"
          className={TITLE_CLASS + (kind === 'start' ? ' font-semibold text-[color:var(--accent)]' : ' text-[color:var(--text-2)]')}
        >
          {t(kindLabelKey(kind))}
        </span>
        <span className={ID_CLASS}>{nodeId}</span>
      </div>
      <div className="mt-1 line-clamp-3 whitespace-pre-line break-words text-[length:var(--fs-12)] leading-4 text-[color:var(--text-2)]">
        {body}
      </div>
      {children}
    </div>
  )
}
