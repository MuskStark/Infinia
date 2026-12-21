/*
 * Node and edge type registries of the builder canvas (card E2): the
 * per-kind card components the stage hands to ReactFlow, keyed by the graph
 * node type, plus the gradient edge. Imports the xyflow stylesheet once for
 * the whole builder (the card chrome keeps each kind's fixed height, so the
 * canvas renders without a measuring pass).
 */
import type { EdgeTypes, NodeTypes } from '@xyflow/react'

import '@xyflow/react/dist/style.css'

import { GradientEdge } from '../GradientEdge.js'
import { ConditionCard } from './ConditionCard.js'
import { LlmCard } from './LlmCard.js'
import { NoteCard } from './NoteCard.js'
import { StartCard } from './StartCard.js'
import { ToolCard } from './ToolCard.js'

export const builderNodeTypes: NodeTypes = {
  start: StartCard,
  tool: ToolCard,
  llm: LlmCard,
  condition: ConditionCard,
  note: NoteCard,
}

/** The canvas registers the one custom gradient edge. */
export const builderEdgeTypes: EdgeTypes = {
  workflow: GradientEdge,
}
