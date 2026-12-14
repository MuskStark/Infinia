/*
 * The one custom edge type (card W4, ui-workflow R16): document edges render
 * as a 1.5px `--border-strong` bezier (selected `--accent`); an edge carrying
 * `data.kind === 'failure'` (the implicit `onFailure:{goto}` error edge the
 * adapter appends) is dashed and carries the small 「失败时」 label.
 */
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { CanvasEdge } from '../canvas/adapter.js'

export function WorkflowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
}: EdgeProps<CanvasEdge>): ReactNode {
  const { t } = useTranslation()
  const failure = data?.kind === 'failure'
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const stroke = selected === true ? 'var(--accent)' : 'var(--border-strong)'
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        style={{
          strokeWidth: 1.5,
          stroke,
          ...(failure ? { strokeDasharray: '6 4' } : {}),
        }}
      />
      {failure ? (
        <EdgeLabelRenderer>
          <span
            data-part="editor-edge-failure-label"
            className="pointer-events-none absolute rounded-[var(--r-sm)] border border-[color:var(--border)] bg-[color:var(--bg)] px-1 text-[11px] text-[color:var(--text-3)]"
            style={{
              transform: `translate(-50%, -50%) translate(${(sourceX + targetX) / 2}px, ${(sourceY + targetY) / 2}px)`,
            }}
          >
            {t('app.workflow.editor.failureEdge')}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}
