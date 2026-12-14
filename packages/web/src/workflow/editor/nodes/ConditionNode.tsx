/*
 * Condition node card (card W4, ui-workflow R16): body is the expression on
 * one line (W3 summary). Two source handles on the right — `source-then` top
 * and `source-else` bottom — each with its small 是/否 label; one target
 * handle left.
 */
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ELSE_HANDLE, SOURCE_HANDLE, THEN_HANDLE, TARGET_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { nodeSummary } from '../../canvas/summary.js'

import { NodeCard } from './NodeCard.js'

const PORT_LABEL_CLASS =
  'pointer-events-none absolute right-1 font-[family-name:var(--mono)] text-[11px] text-[color:var(--text-3)]'

export function ConditionNode({ data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const node = data.node
  const summary = nodeSummary(node)
  if (node.type !== 'condition' || summary.kind !== 'condition') return null
  const body = summary.expression
  return (
    <NodeCard kind="condition" nodeId={node.id} body={body} errorCount={data.errorCount} selected={selected === true}>
      <Handle type="target" position={Position.Left} id={TARGET_HANDLE} />
      {/* 上下两个出口柄（R16）：then 在上、else 在下，分别标「是」「否」—
          the offsets mirror the declared then/else handle bounds (25%/75%). */}
      <Handle type="source" position={Position.Right} id={THEN_HANDLE} style={{ top: 19 }} />
      <span data-part="editor-port-label" data-port="then" className={PORT_LABEL_CLASS} style={{ top: 12 }}>
        {t('app.workflow.editor.port.then')}
      </span>
      <Handle type="source" position={Position.Right} id={ELSE_HANDLE} style={{ top: 'auto', bottom: 19 }} />
      <span data-part="editor-port-label" data-port="else" className={PORT_LABEL_CLASS} style={{ bottom: 12 }}>
        {t('app.workflow.editor.port.else')}
      </span>
    </NodeCard>
  )
}
