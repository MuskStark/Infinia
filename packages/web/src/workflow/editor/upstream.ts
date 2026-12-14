/*
 * Upstream lookup (card W4, ui-workflow R18): the transitive predecessors of
 * a node along the document edges — the nodes whose `output` a template may
 * reference (`{{nodes.<id>.output}}`, S-10 参数模板: 传递前驱). The run input
 * is referenced through `{{input.<fieldId>}}` and is not a graph node, so the
 * inspector lists it separately from the start node itself (S-10: start 不可
 * 被 `nodes.` 引用).
 */
import type { WorkflowGraph } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'

/** One reference the 插入引用 menu can insert at the caret. */
export interface UpstreamRef {
  /** The referenced node id (empty for run-input fields). */
  nodeId: string
  /** Display label: the node's label, else its id; the field id for inputs. */
  label: string
  /** The full template text inserted at the caret. */
  template: string
}

/** Transitive predecessor ids of `id` in `graph` (edges only, self excluded). */
export function upstreamIdsOf(graph: WorkflowGraph, id: string): string[] {
  const incoming = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const list = incoming.get(edge.to)
    if (list === undefined) incoming.set(edge.to, [edge.from])
    else list.push(edge.from)
  }
  const seen = new Set<string>()
  const stack = [...(incoming.get(id) ?? [])]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === undefined || current === id || seen.has(current)) continue
    seen.add(current)
    stack.push(...(incoming.get(current) ?? []))
  }
  return [...seen]
}

/**
 * The insert-reference entries for a node: one per start-node input field
 * (`{{input.<fieldId>}}`) plus one per transitive predecessor
 * (`{{nodes.<id>.output}}`). The graph doc supplies the labels.
 */
export function upstreamRefsOf(doc: EditorDocumentData, nodeId: string): UpstreamRef[] {
  const refs: UpstreamRef[] = []
  const start = doc.graph.nodes.find((node) => node.type === 'start')
  if (start !== undefined && start.type === 'start') {
    for (const field of start.inputs) {
      refs.push({ nodeId: '', label: field.id, template: `{{input.${field.id}}}` })
    }
  }
  for (const id of upstreamIdsOf(doc.graph, nodeId)) {
    const node = doc.graph.nodes.find((entry) => entry.id === id)
    const label = node?.label !== undefined && node.label !== '' ? node.label : id
    refs.push({ nodeId: id, label, template: `{{nodes.${id}.output}}` })
  }
  return refs
}
