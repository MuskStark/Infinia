/*
 * Reference grammar checks (card E3): a stored reference `{{input.f}}` /
 * `{{nodes.id.output.field}}` is parsed, then checked against the document —
 * a missing node draws "the node no longer exists", a missing field "pick it
 * again". Expressions carry every reference they embed, so the unknown ones
 * are flagged per occurrence.
 */
import type { WorkflowGraph, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { CatalogTool } from '../contracts.js'
import type { EditorDocumentData } from '../../canvas/document.js'

import { outputFieldsOf } from './fields.js'
import { referencesIn } from '../model.js'

/** What a reference body points at. */
export type ReferenceTarget =
  | { readonly kind: 'input'; readonly field: string }
  | { readonly kind: 'output'; readonly nodeId: string; readonly field?: string }

/** Parses a reference (with or without its braces); null when unparseable. */
export function parseReference(reference: string): ReferenceTarget | null {
  const body = reference.replace(/^\{\{/, '').replace(/\}\}$/, '').trim()
  if (body.startsWith('input.')) return { kind: 'input', field: body.slice('input.'.length) }
  const match = /^nodes\.([a-z][a-z0-9-]*)\.output(?:\.([a-z0-9_]+))?$/i.exec(body)
  if (match === null) return null
  const nodeId = match[1] ?? ''
  const field = match[2]
  return field === undefined ? { kind: 'output', nodeId } : { kind: 'output', nodeId, field }
}

/** Why a reference does not resolve against the document. */
export type ReferenceProblem = 'nodeMissing' | 'fieldMissing'

/** The reference's problem against the document, or null when it resolves. */
export function referenceProblem(
  reference: string,
  doc: EditorDocumentData,
  catalog: readonly CatalogTool[],
): ReferenceProblem | null {
  const target = parseReference(reference)
  if (target === null) return 'fieldMissing'
  if (target.kind === 'input') {
    const start = doc.graph.nodes.find((node) => node.type === 'start')
    if (start === undefined || start.type !== 'start') return 'fieldMissing'
    return start.inputs.some((field) => field.id === target.field) ? null : 'fieldMissing'
  }
  const node = findNode(doc.graph, target.nodeId)
  if (node === undefined) return 'nodeMissing'
  if (target.field === undefined) return null
  const declared = outputFieldsOf(node, catalog)
  if (declared.length === 0) return null // outputs not declared: every field is accepted
  return declared.some((field) => field.name === target.field) ? null : 'fieldMissing'
}

/** The embedded references that do not resolve, as canonical `{{…}}` strings. */
export function unknownReferencesIn(
  text: string,
  doc: EditorDocumentData,
  catalog: readonly CatalogTool[],
): string[] {
  return referencesIn(text)
    .filter((body) => referenceProblem(`{{${body}}}`, doc, catalog) !== null)
    .map((body) => `{{${body}}}`)
}

/** The count of downstream nodes: outgoing document edges (run edges only). */
export function downstreamCountOf(graph: WorkflowGraph, nodeId: string): number {
  return graph.edges.filter((edge) => edge.from === nodeId).length
}

function findNode(graph: WorkflowGraph, id: string): WorkflowGraphNode | undefined {
  return graph.nodes.find((node) => node.id === id)
}
