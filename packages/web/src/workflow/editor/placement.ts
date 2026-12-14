/*
 * Placement of freshly added nodes (card W4, ui-workflow R16/R21): the new
 * node's initial position comes from the auto arrangement, computed on a
 * position-stripped projection so the existing nodes never move — the layout
 * orders the whole graph, but only the newcomer adopts its slot.
 */
import type { EditorDocumentData } from '../canvas/document.js'
import { autoLayout } from '../canvas/layout.js'
import { moveNode } from '../canvas/operations.js'

/**
 * A document where the `newIds` nodes carry their auto-layout position and
 * every pre-existing node keeps its own (one history step — the caller
 * `replace()`s the result).
 */
export function placeNewNodes(withNew: EditorDocumentData, newIds: readonly string[]): EditorDocumentData {
  const stripped: EditorDocumentData = {
    ...withNew,
    graph: {
      nodes: withNew.graph.nodes.map((node) => stripPosition(node)),
      edges: withNew.graph.edges,
    },
  }
  const arranged = autoLayout(stripped)
  let next = withNew
  for (const id of newIds) {
    const position = arranged.graph.nodes.find((node) => node.id === id)?.position
    if (position !== undefined) next = moveNode(next, id, position).doc
  }
  return next
}

/** The node kind stays; only the optional position drops. */
function stripPosition(node: EditorDocumentData['graph']['nodes'][number]): EditorDocumentData['graph']['nodes'][number] {
  const { position: _position, ...rest } = node
  return rest as typeof node
}
