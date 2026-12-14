/*
 * Tool node card (card W4, ui-workflow R16): body shows the tool name and
 * the parameter-key count (from the W3 summary). One target handle left, one
 * source handle right.
 */
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SOURCE_HANDLE, TARGET_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { nodeSummary } from '../../canvas/summary.js'

import { NodeCard } from './NodeCard.js'

export function ToolNode({ data, selected }: NodeProps<CanvasNode>): ReactNode {
  const { t } = useTranslation()
  const node = data.node
  const summary = nodeSummary(node)
  if (node.type !== 'tool' || summary.kind !== 'tool') return null
  const body = summary.tool === '' ? '—' : `${summary.tool} · ${t('app.workflow.editor.tool.paramCount', { n: summary.paramCount })}`
  return (
    <NodeCard kind="tool" nodeId={node.id} body={body} errorCount={data.errorCount} selected={selected === true}>
      <Handle type="target" position={Position.Left} id={TARGET_HANDLE} />
      <Handle type="source" position={Position.Right} id={SOURCE_HANDLE} />
    </NodeCard>
  )
}
