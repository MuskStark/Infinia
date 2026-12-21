/*
 * Canvas adapter (card W3; ui-workflow R16/R19, example E17): converts the
 * graph document to the `@xyflow/react` v12 shapes the canvas renders (and
 * back). Types only are imported from `@xyflow/react` — the components live
 * in card W4's React layer.
 *
 * Handle id convention (R16): every non-note node has one left target handle
 * `target` and one right source handle `source`; a condition node carries
 * two extra source handles `source-then` / `source-else`. An edge's
 * `fromPort` maps to the source handle (`out` → `source`); the target side
 * is always `target` (every node kind has one input handle, R16); several
 * edges may end at the same target. The implicit
 * `onFailure:{goto}` error edge (S-10 R3) is rendered as a dashed edge with
 * `data.kind = 'failure'` and is not part of the document edges.
 */

import { Position, type Edge, type Node, type NodeHandle, type XYPosition } from '@xyflow/react'
import type { WorkflowGraph, WorkflowGraphEdge, WorkflowGraphNode, WorkflowGraphPosition } from '@infinia/v2-protocol'

/** One entry of the 422 / `POST /workflows/validate` diagnostics list (R19). */
export interface CanvasValidationIssue {
  code: string
  message: string
  nodeId?: string
}

/** `data` of a canvas node: the document node plus its problem count (R19). */
export interface CanvasNodeData extends Record<string, unknown> {
  node: WorkflowGraphNode
  /** Number of validation issues naming this node (red ring + badge). */
  errorCount: number
}

/** `data` of a canvas edge: document-edge index, or the failure marker. */
export interface CanvasEdgeData extends Record<string, unknown> {
  /** `'failure'` on the implicit goto edge; absent on document edges. */
  kind?: 'failure'
  /** Index of the document edge rendered here; absent on failure edges. */
  index?: number
}

export type CanvasNode = Node<CanvasNodeData>
export type CanvasEdge = Edge<CanvasEdgeData>

/** The xyflow node type per graph node kind (W4 registers these components). */
export type CanvasNodeType = WorkflowGraphNode['type']

/** Handle ids the canvas nodes render (R16). */
export const SOURCE_HANDLE = 'source'
export const TARGET_HANDLE = 'target'
export const THEN_HANDLE = 'source-then'
export const ELSE_HANDLE = 'source-else'

/**
 * Declared card metrics (R16, card W4; card metrics renewed by E2's rebuild,
 * 2026-12-15): the canvas nodes carry their size and their handle bounds
 * instead of waiting for DOM measurement — the 240px declared width backs a
 * content-sized card with a 200px minimum, and the heights follow each
 * kind's card chrome (tool/llm 76, start 76 + 20 per input row, condition
 * 112, note 88), so the canvas renders completely (and deterministically in
 * jsdom) from the projection alone.
 */
export const CARD_WIDTH = 240
export const CARD_HEIGHT = 76
export const CONDITION_CARD_HEIGHT = 112
export const NOTE_CARD_HEIGHT = 88
/** The start card: base chrome plus one 20px row per run-time input. */
export const START_CARD_BASE_HEIGHT = 76
export const START_CARD_ROW_HEIGHT = 20

/** The declared height of one node (kind chrome + the start input rows). */
export function cardHeightOf(node: WorkflowGraphNode): number {
  if (node.type === 'condition') return CONDITION_CARD_HEIGHT
  if (node.type === 'note') return NOTE_CARD_HEIGHT
  if (node.type === 'start') {
    return START_CARD_BASE_HEIGHT + node.inputs.length * START_CARD_ROW_HEIGHT
  }
  return CARD_HEIGHT
}

/** The declared handles of one node kind (relative px offsets). */
function handlesFor(node: WorkflowGraphNode): NodeHandle[] {
  if (node.type === 'note') return [] // 便签没有连线柄（R16）
  const height = cardHeightOf(node)
  if (node.type === 'condition') {
    return [
      { id: TARGET_HANDLE, x: 0, y: height / 2, position: Position.Left, type: 'target' },
      { id: THEN_HANDLE, x: CARD_WIDTH, y: height * 0.25, position: Position.Right, type: 'source' },
      { id: ELSE_HANDLE, x: CARD_WIDTH, y: height * 0.75, position: Position.Right, type: 'source' },
    ]
  }
  return [
    { id: TARGET_HANDLE, x: 0, y: height / 2, position: Position.Left, type: 'target' },
    { id: SOURCE_HANDLE, x: CARD_WIDTH, y: height / 2, position: Position.Right, type: 'source' },
  ]
}

/** The declared size of one node kind (px). */
function sizeOf(node: WorkflowGraphNode): { width: number; height: number } {
  return { width: CARD_WIDTH, height: cardHeightOf(node) }
}

/** Map an edge's `fromPort` to its source handle id. */
export function portToHandle(port: WorkflowGraphEdge['fromPort']): string {
  if (port === 'then') return THEN_HANDLE
  if (port === 'else') return ELSE_HANDLE
  return SOURCE_HANDLE
}

/** Map a source handle id back to the document `fromPort` (absent for out). */
export function handleToPort(handle: string | null | undefined): WorkflowGraphEdge['fromPort'] {
  if (handle === THEN_HANDLE) return 'then'
  if (handle === ELSE_HANDLE) return 'else'
  return undefined
}

/** Stable id of the canvas edge rendering document edge `index`. */
function documentEdgeId(edge: WorkflowGraphEdge, index: number): string {
  return `edge:${String(index)}:${edge.from}->${String(edge.to)}`
}

/** Stable id of the dashed failure edge for a tool node's goto target. */
function failureEdgeId(from: string, to: string): string {
  return `failure:${from}->${String(to)}`
}

/** Canvas fallback position for a node the graph does not place yet. */
const FALLBACK_POSITION: WorkflowGraphPosition = { x: 0, y: 0 }

/** Is the node one that may carry edge endpoints (no notes, S-10 Edge rules)? */
function isConnectable(node: WorkflowGraphNode | undefined): boolean {
  return node !== undefined && node.type !== 'note'
}

/**
 * Renders the graph document as canvas nodes and edges (E17). Explicit
 * edges whose endpoints are missing or notes are skipped (only reachable
 * through a hand-edited JSON submission; the server refuses them on save).
 * The implicit failure edges of `onFailure:{goto}` tool nodes are appended
 * as dashed edges when both endpoints exist.
 */
export function graphToCanvas(
  graph: WorkflowGraph,
  validationErrors: readonly CanvasValidationIssue[] = [],
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const byId = new Map<string, WorkflowGraphNode>(graph.nodes.map((node) => [node.id, node]))
  const errorCount = new Map<string, number>()
  for (const issue of validationErrors) {
    if (issue.nodeId === undefined) continue
    errorCount.set(issue.nodeId, (errorCount.get(issue.nodeId) ?? 0) + 1)
  }

  const nodes: CanvasNode[] = graph.nodes.map((node) => ({
    id: node.id,
    type: node.type,
    position: node.position ?? FALLBACK_POSITION,
    // Declared metrics + handles: the canvas is fully renderable without a
    // measuring pass (card W4; R16's fixed 240px card).
    width: sizeOf(node).width,
    height: sizeOf(node).height,
    handles: handlesFor(node),
    data: { node, errorCount: errorCount.get(node.id) ?? 0 },
  }))

  const edges: CanvasEdge[] = []
  graph.edges.forEach((edge, index) => {
    if (!isConnectable(byId.get(edge.from)) || !isConnectable(byId.get(edge.to))) return
    edges.push({
      id: documentEdgeId(edge, index),
      source: edge.from,
      target: edge.to,
      sourceHandle: portToHandle(edge.fromPort),
      targetHandle: TARGET_HANDLE,
      data: { index },
    })
  })
  for (const node of graph.nodes) {
    if ((node.type !== 'tool' && node.type !== 'llm') || typeof node.onFailure !== 'object') continue
    const to = node.onFailure.goto
    if (!isConnectable(byId.get(to))) continue
    edges.push({
      id: failureEdgeId(node.id, to),
      source: node.id,
      target: to,
      sourceHandle: SOURCE_HANDLE,
      targetHandle: TARGET_HANDLE,
      // Dashed stroke (R16 虚线); the edge component reads `kind` for the
      // 「失败时」 label and colors — user-facing text stays in i18n (W4).
      style: { strokeDasharray: '6 4' },
      data: { kind: 'failure' },
    })
  }
  return { nodes, edges }
}

/** Rounds a canvas (pixel) position into a document position. */
export function canvasPositionToGraph(position: XYPosition): WorkflowGraphPosition {
  return { x: Math.round(position.x), y: Math.round(position.y) }
}

/**
 * The inverse of `graphToCanvas`: canvas nodes and document edges back into
 * a graph, positions rounded through `canvasPositionToGraph`. Failure edges
 * (`data.kind === 'failure'`) are not document edges and are dropped; the
 * round trip normalizes an explicit `fromPort: 'out'` to absent (both are
 * legal per S-10).
 */
export function canvasToGraph(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): WorkflowGraph {
  const graphNodes: WorkflowGraphNode[] = nodes.map((node) => {
    const documentNode = node.data.node
    return withPosition(documentNode, canvasPositionToGraph(node.position))
  })
  const graphEdges: WorkflowGraphEdge[] = []
  for (const edge of edges) {
    if (edge.data?.kind === 'failure') continue
    const port = handleToPort(edge.sourceHandle)
    graphEdges.push(port === undefined ? { from: edge.source, to: edge.target } : { from: edge.source, fromPort: port, to: edge.target })
  }
  return { nodes: graphNodes, edges: graphEdges }
}

/** Kind-preserving position write (same shape as operations.ts). */
function withPosition(node: WorkflowGraphNode, position: WorkflowGraphPosition): WorkflowGraphNode {
  switch (node.type) {
    case 'start':
      return { ...node, position }
    case 'tool':
      return { ...node, position }
    case 'llm':
      return { ...node, position }
    case 'condition':
      return { ...node, position }
    case 'note':
      return { ...node, position }
  }
}
