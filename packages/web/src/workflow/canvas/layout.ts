/*
 * Auto layout (card W3; ui-workflow R21, example E21): longest-path layering
 * from `start`. Layer 0 is the start node; a node's layer is
 * max(layer of its incoming sources) + 1 over the document edges (sources
 * that have no layer — unreachable, or locked behind a cycle of a mid-edit
 * document — contribute nothing). Nodes unreachable from start (notes,
 * goto-only recovery targets, cycle-locked nodes) follow after the deepest
 * layer, in id order, one layer each. Within a layer nodes are ordered by id
 * (code-point sort), top to bottom. Column pitch 300, row pitch 130, origin
 * (40, 40). Pure — `autoLayout` returns a new document and never touches its
 * input.
 */

import type { WorkflowGraph, WorkflowGraphNode, WorkflowGraphPosition } from '@infinia/v2-protocol'

import type { EditorDocumentData } from './document.js'

export const LAYOUT_ORIGIN_X = 40
export const LAYOUT_ORIGIN_Y = 40
export const LAYOUT_COLUMN_PITCH = 300
export const LAYOUT_ROW_PITCH = 130

/** Code-point order of two ids (rows inside a layer, and the trailing group). */
function compareIds(a: string, b: string): number {
  const left = Array.from(a)
  const right = Array.from(b)
  const length = Math.min(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const l = left[i]?.codePointAt(0) ?? 0
    const r = right[i]?.codePointAt(0) ?? 0
    if (l !== r) return l < r ? -1 : 1
  }
  return left.length - right.length
}

function pushSuccessor(successors: Map<string, string[]>, from: string, to: string): void {
  const list = successors.get(from)
  if (list === undefined) successors.set(from, [to])
  else list.push(to)
}

/**
 * The layer of every node the layering reaches, keyed by id. The walk runs
 * over the explicit document edges only (an `onFailure:{goto}` target
 * without a real incoming edge is unreachable, hence trailing, per R21's
 * 入边 = document edges). With no `start` at all the map stays empty and the
 * whole graph trails from layer 0.
 */
function longestPathLayers(graph: WorkflowGraph): Map<string, number> {
  const layers = new Map<string, number>()
  const start = graph.nodes.find((node) => node.type === 'start')
  if (start === undefined) return layers
  layers.set(start.id, 0)

  const successors = new Map<string, string[]>()
  for (const edge of graph.edges) pushSuccessor(successors, edge.from, edge.to)

  // The nodes reachable from start over the explicit edges.
  const reachable = new Set<string>([start.id])
  const stack = [start.id]
  while (stack.length > 0) {
    const id = stack.pop()
    if (id === undefined) continue
    for (const next of successors.get(id) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next)
        stack.push(next)
      }
    }
  }

  // Longest-path layering inside the reachable subgraph, Kahn order. Edges
  // with a source outside the subgraph neither gate nor contribute; nodes
  // behind a cycle never settle and stay out of the map.
  const incoming = new Map<string, number>()
  for (const id of reachable) incoming.set(id, 0)
  for (const edge of graph.edges) {
    if (reachable.has(edge.from) && reachable.has(edge.to)) {
      incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1)
    }
  }
  const queue = [...reachable].filter((id) => (incoming.get(id) ?? 0) === 0)
  while (queue.length > 0) {
    const id = queue.shift()
    if (id === undefined) continue
    const layer = layers.get(id)
    if (layer === undefined) continue
    for (const next of successors.get(id) ?? []) {
      if (!reachable.has(next)) continue
      const candidate = layer + 1
      const known = layers.get(next)
      if (known === undefined || candidate > known) layers.set(next, candidate)
      const left = (incoming.get(next) ?? 0) - 1
      incoming.set(next, left)
      if (left === 0) queue.push(next)
    }
  }
  return layers
}

/** Canvas position of a node in `layer` on row `row` (R21 geometry). */
export function layoutPosition(layer: number, row: number): WorkflowGraphPosition {
  return {
    x: LAYOUT_ORIGIN_X + layer * LAYOUT_COLUMN_PITCH,
    y: LAYOUT_ORIGIN_Y + row * LAYOUT_ROW_PITCH,
  }
}

/**
 * Position per node id: reachable nodes laid out layer by layer with rows in
 * id order, then the unreachable nodes after the deepest layer, in id order,
 * one layer each.
 */
function computePlacement(graph: WorkflowGraph): Map<string, WorkflowGraphPosition> {
  const settled = longestPathLayers(graph)
  const trailing = graph.nodes
    .filter((node) => !settled.has(node.id))
    .map((node) => node.id)
    .sort(compareIds)
  const deepest = Math.max(-1, ...settled.values())

  const byLayer = new Map<number, string[]>()
  for (const node of graph.nodes) {
    const layer = settled.get(node.id)
    if (layer === undefined) continue
    const list = byLayer.get(layer) ?? []
    list.push(node.id)
    byLayer.set(layer, list)
  }

  const rows = new Map<number, number>()
  const placement = new Map<string, WorkflowGraphPosition>()
  const place = (id: string, layer: number): void => {
    const row = rows.get(layer) ?? 0
    rows.set(layer, row + 1)
    placement.set(id, layoutPosition(layer, row))
  }
  for (const layer of [...byLayer.keys()].sort((a, b) => a - b)) {
    const ids = byLayer.get(layer) ?? []
    ids.sort(compareIds)
    for (const id of ids) place(id, layer)
  }
  trailing.forEach((id, at) => place(id, deepest + 1 + at))
  return placement
}

/** True only when no node of the graph carries a position (R21). */
export function needsAutoLayout(graph: WorkflowGraph): boolean {
  return graph.nodes.every((node) => node.position === undefined)
}

/** A new document with every node positioned by the auto layout (R21). */
export function autoLayout(doc: EditorDocumentData): EditorDocumentData {
  const placement = computePlacement(doc.graph)
  const nodes = doc.graph.nodes.map((node) => {
    const position = placement.get(node.id)
    return position === undefined ? node : withPosition(node, position)
  })
  return { ...doc, graph: { nodes, edges: doc.graph.edges } }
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
