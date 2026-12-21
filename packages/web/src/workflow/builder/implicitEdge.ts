/*
 * Implicit edges from exact node references (integration rule of card E3):
 * when a node patch sets a field to an exact reference `{{nodes.<id>.…}}`
 * (`inputSourceOf` mode 'reference') and no edge yet runs from that node to
 * the patched one, the edge is added — port from `defaultPortOf` — in the
 * same history step as the patch, but only when the connection is legal
 * (`canConnect`); a refusal silently skips the edge.
 */
import type { JsonValue } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'
import { addEdge, canConnect, updateNode, type NodePatch } from '../canvas/operations.js'
import { defaultPortOf, inputSourceOf } from './model.js'

/** The node an exact `{{nodes.<id>.…}}` reference points at, else null. */
export function referenceNodeIdOf(value: JsonValue | undefined): string | null {
  const { mode, reference } = inputSourceOf(value)
  if (mode !== 'reference' || reference === undefined) return null
  const match = /^nodes\.([a-z][a-z0-9-]*)\./.exec(reference.slice(2, -2))
  return match?.[1] ?? null
}

/** The upstream node ids named by one patch's reference-valued fields. */
function referencedIds(patch: NodePatch): string[] {
  const ids = new Set<string>()
  for (const value of Object.values(patch.params ?? {})) {
    const id = referenceNodeIdOf(value)
    if (id !== null) ids.add(id)
  }
  if (patch.expr !== undefined) {
    for (const value of [patch.expr.left, patch.expr.right]) {
      const id = referenceNodeIdOf(value)
      if (id !== null) ids.add(id)
    }
  }
  return [...ids]
}

/**
 * Applies `patch` and then every implicit edge the patch's exact references
 * imply — one composed document, so the caller's single `replace()` keeps
 * the patch and its edges in one history step.
 */
export function patchWithImplicitEdges(doc: EditorDocumentData, id: string, patch: NodePatch): EditorDocumentData {
  let next = updateNode(doc, id, patch).doc
  for (const source of referencedIds(patch)) {
    if (source === id) continue
    if (next.graph.edges.some((edge) => edge.from === source && edge.to === id)) continue
    const port = defaultPortOf(source, next) ?? 'out'
    if (canConnect(next, source, port, id) !== null) continue
    next = addEdge(next, source, port, id).doc
  }
  return next
}
