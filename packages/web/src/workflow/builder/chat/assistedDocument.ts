/*
 * Landing one AI edit on the document (ui-workflow R30〔2026-12-21 重写〕,
 * example E25). The user keeps working the canvas while the AI draws — the
 * AI is the co-pilot, not the owner — so an edit must never replace the
 * canvas with the server's copy. `assistedDocument` performs a three-way
 * merge:
 *
 *   base   the canvas the edit started from (the request's canvas, or the
 *          previous edit's graph inside the same turn),
 *   theirs the event's graph (what the server's compiler left),
 *   live   the document on screen right now.
 *
 * What lands is the DIFFERENCE between base and theirs, applied to live:
 * - a node the edit touched (`changedNodeIds`) takes the event's version —
 *   added, updated or removed;
 * - a node the edit did not touch stays exactly as the canvas holds it: its
 *   live position, and a node the user added or removed during the turn
 *   stays added or removed (the event never resurrects or erases it);
 * - an edge the edit added is added, an edge it removed is removed, every
 *   other edge stays as the canvas holds it.
 * The result is re-checked against the S-10 graph shape, and an edit whose
 * delta cannot land on the live canvas (an added edge pointing at a node the
 * user has just deleted) is refused whole: `invalid`, nothing committed.
 *
 * Pure — the shell commits the returned document as one history step.
 */
import { WorkflowGraphSchema, type AssistApplied, type WorkflowGraph, type WorkflowGraphEdge } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'

export type AssistedOutcome =
  | { readonly ok: true; readonly doc: EditorDocumentData; readonly changedNodeIds: readonly string[] }
  | { readonly ok: false }

/** The identity of an edge (an absent `fromPort` is `out`). */
function edgeKey(edge: WorkflowGraphEdge): string {
  return `${edge.from}|${edge.fromPort ?? 'out'}|${edge.to}`
}

function keySet(edges: readonly WorkflowGraphEdge[]): Set<string> {
  return new Set(edges.map(edgeKey))
}

/**
 * The document after `applied` lands on `doc`, given the `base` graph the
 * edit started from; `invalid` when the event's graph does not parse or its
 * delta cannot be applied to the live canvas.
 */
export function assistedDocument(doc: EditorDocumentData, applied: AssistApplied, base: WorkflowGraph): AssistedOutcome {
  const parsed = WorkflowGraphSchema.safeParse(applied.graph)
  if (!parsed.success) return { ok: false }
  const theirs = parsed.data
  const live = doc.graph
  const touched = new Set(applied.changedNodeIds)
  const liveById = new Map(live.nodes.map((node) => [node.id, node]))
  const theirsById = new Map(theirs.nodes.map((node) => [node.id, node]))
  const positions = new Map(live.nodes.map((node) => [node.id, node.position]))

  // Nodes: the untouched live nodes in their live order, with each touched
  // node replaced in place; a touched node that is new goes after the node
  // that precedes it in the event's order (else at the end).
  const result: (typeof live.nodes)[number][] = []
  const placed = new Set<string>()
  for (const node of live.nodes) {
    const next = touched.has(node.id) ? theirsById.get(node.id) : node
    if (next === undefined) continue // removed by the edit
    result.push(positions.has(node.id) && next.position === undefined ? { ...next, position: positions.get(node.id) } : next)
    placed.add(node.id)
  }
  for (let at = 0; at < theirs.nodes.length; at += 1) {
    const node = theirs.nodes[at]
    if (node === undefined || !touched.has(node.id) || placed.has(node.id)) continue
    let anchor = -1
    for (let before = at - 1; before >= 0 && anchor === -1; before -= 1) {
      anchor = result.findIndex((entry) => entry.id === theirs.nodes[before]?.id)
    }
    if (anchor === -1) result.push(node)
    else result.splice(anchor + 1, 0, node)
    placed.add(node.id)
  }

  // Edges: apply the edit's edge difference onto the live edges.
  const baseKeys = keySet(base.edges)
  const theirsKeys = keySet(theirs.edges)
  const removed = new Set([...baseKeys].filter((key) => !theirsKeys.has(key)))
  const edges = live.edges.filter((edge) => !removed.has(edgeKey(edge)))
  const liveKeys = keySet(edges)
  for (const edge of theirs.edges) {
    const key = edgeKey(edge)
    if (baseKeys.has(key) || liveKeys.has(key)) continue
    edges.push(edge)
    liveKeys.add(key)
  }

  // The delta must land on a coherent graph: a node the edit touched but the
  // event lacks (removed) must be gone, every edge must still find both of
  // its nodes, and the whole result must parse as a workflow graph.
  const ids = new Set(result.map((node) => node.id))
  if (edges.some((edge) => !ids.has(edge.from) || !ids.has(edge.to))) return { ok: false }
  const merged = WorkflowGraphSchema.safeParse({ nodes: result, edges })
  if (!merged.success) return { ok: false }
  return {
    ok: true,
    doc: { ...doc, graph: merged.data },
    changedNodeIds: applied.changedNodeIds.filter((id) => ids.has(id)),
  }
}
