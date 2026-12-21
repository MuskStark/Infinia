/*
 * Node card summaries (card W3; ui-workflow R16): the body text each node
 * card shows — a tool node's tool name and parameter-key count, a condition
 * node's expression on one line, a note's first two lines, a start node's
 * input field names. The kind label and the node id of the title row are the
 * card component's concern (W4, i18n), so nothing user-facing is composed
 * here — the values are returned as data.
 */

import type { WorkflowGraphNode } from '@infinia/v2-protocol'

/** The body content of one node card, keyed by node kind (R16). */
export type NodeSummary =
  | { kind: 'start'; fields: string[] }
  | { kind: 'tool'; tool: string; paramCount: number }
  | { kind: 'llm'; promptLine: string }
  | { kind: 'condition'; expression: string }
  | { kind: 'note'; lines: string[] }

/** Collapses a template side to the single line the condition card shows. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** The summary of a graph node (ui-workflow R16). */
export function nodeSummary(node: WorkflowGraphNode): NodeSummary {
  switch (node.type) {
    case 'start':
      return { kind: 'start', fields: node.inputs.map((field) => field.id) }
    case 'tool':
      return { kind: 'tool', tool: node.tool, paramCount: Object.keys(node.params).length }
    case 'llm':
      return { kind: 'llm', promptLine: oneLine(node.prompt.split('\n', 1)[0] ?? '') }
    case 'condition': {
      const left = oneLine(node.expr.left)
      const right = node.expr.right === undefined ? '' : oneLine(node.expr.right)
      return { kind: 'condition', expression: right === '' ? `${left} ${node.expr.op}` : `${left} ${node.expr.op} ${right}` }
    }
    case 'note':
      return { kind: 'note', lines: node.text.split('\n', 2) }
  }
}
