/*
 * Start node card (card W4, ui-workflow R16): accent kind label, body lists
 * the run-input field ids. One left target handle and one right source
 * handle like every connectable node.
 */
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { ReactNode } from 'react'

import { SOURCE_HANDLE, TARGET_HANDLE, type CanvasNode } from '../../canvas/adapter.js'
import { nodeSummary } from '../../canvas/summary.js'

import { NodeCard } from './NodeCard.js'

export function StartNode({ data, selected }: NodeProps<CanvasNode>): ReactNode {
  const node = data.node
  const summary = nodeSummary(node)
  if (node.type !== 'start' || summary.kind !== 'start') return null
  const body = summary.fields.length === 0 ? '—' : summary.fields.join('、')
  return (
    <NodeCard kind="start" nodeId={node.id} body={body} errorCount={data.errorCount} selected={selected === true}>
      <Handle type="target" position={Position.Left} id={TARGET_HANDLE} isConnectable={false} />
      <Handle type="source" position={Position.Right} id={SOURCE_HANDLE} />
    </NodeCard>
  )
}
