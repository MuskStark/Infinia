/*
 * Node and edge type registries (card W4): the per-kind components the
 * canvas stage hands to ReactFlow, keyed by the graph node type (the adapter
 * derives `type` straight from the document node), plus the single custom
 * workflow edge. Imports the xyflow stylesheet once for the whole editor
 * (ui-workflow R16).
 */
import type { EdgeTypes, NodeTypes } from '@xyflow/react'

import '@xyflow/react/dist/style.css'

import { WorkflowEdge } from '../FailureEdge.js'

import { ConditionNode } from './ConditionNode.js'
import { NoteNode } from './NoteNode.js'
import { StartNode } from './StartNode.js'
import { ToolNode } from './ToolNode.js'

export const editorNodeTypes: NodeTypes = {
  start: StartNode,
  tool: ToolNode,
  condition: ConditionNode,
  note: NoteNode,
}

/** The canvas only registers the one custom workflow edge (FailureEdge.tsx). */
export const editorEdgeTypes: EdgeTypes = {
  workflow: WorkflowEdge,
}
