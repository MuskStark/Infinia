/*
 * The variable tree's rows (card E3): everything a reference may point at,
 * grouped — the workflow inputs first, then one group per upstream node
 * (transitively, cycle-safe) whose whole output and declared output fields
 * are pickable rows. Titles may be `app.*` keys (the localized group label);
 * compatibility is marked by ../model.ts markCompatibility at render time.
 */
import type { WorkflowGraph } from '@infinia/v2-protocol'

import type { CatalogTool, VariableRow } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

import { outputFieldsOf } from './fields.js'

/** The group header title for the workflow inputs (an i18n key). */
export const INPUTS_GROUP_KEY = 'app.workflow.builder.vars.inputs'
/** The whole-output row title (an i18n key). */
export const WHOLE_OUTPUT_KEY = 'app.workflow.builder.vars.wholeOutput'

/** Transitive predecessor ids of `id` along the document edges (no cycles). */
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

/** A node's display title: its label when set, else its id. */
export function nodeTitleOf(doc: EditorDocumentData, id: string): string {
  const node = doc.graph.nodes.find((entry) => entry.id === id)
  if (node === undefined) return id
  return node.label !== undefined && node.label !== '' ? node.label : id
}

/**
 * The picker rows for a node: the workflow-inputs group (one row per start
 * field), then per upstream node a group with the whole-output row and one
 * row per declared output field. `markCompatibility` greys what cannot feed
 * the edited field's type.
 */
export function variableRowsOf(
  doc: EditorDocumentData,
  nodeId: string,
  catalog: readonly CatalogTool[],
): VariableRow[] {
  const rows: VariableRow[] = []
  const start = doc.graph.nodes.find((node) => node.type === 'start')
  if (start !== undefined && start.type === 'start' && start.inputs.length > 0) {
    rows.push({
      reference: '',
      title: INPUTS_GROUP_KEY,
      kind: 'input',
      type: 'any',
      compatible: true,
      children: start.inputs.map((field) => ({
        reference: `{{input.${field.id}}}`,
        title: field.label !== '' ? field.label : field.id,
        kind: 'input',
        type: field.type,
        compatible: true,
      })),
    })
  }
  for (const id of upstreamIdsOf(doc.graph, nodeId)) {
    const node = doc.graph.nodes.find((entry) => entry.id === id)
    // Notes are never connectable; the start node is the workflow-inputs
    // group above — the `{{nodes.<id>…}}` grammar excludes both.
    if (node === undefined || node.type === 'note' || node.type === 'start') continue
    const title = nodeTitleOf(doc, id)
    const children: VariableRow[] = [
      { reference: `{{nodes.${id}.output}}`, title: WHOLE_OUTPUT_KEY, kind: 'output', type: 'any', compatible: true, nodeId: id, nodeTitle: title },
    ]
    for (const output of outputFieldsOf(node, catalog)) {
      children.push({
        reference: `{{nodes.${id}.output.${output.name}}}`,
        title: output.name,
        kind: 'output',
        type: output.type,
        compatible: true,
        nodeId: id,
        nodeTitle: title,
      })
    }
    rows.push({ reference: '', title, nodeId: id, nodeTitle: title, kind: 'output', type: 'any', compatible: true, children })
  }
  return rows
}
