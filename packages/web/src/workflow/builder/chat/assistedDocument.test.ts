import { describe, expect, it } from 'vitest'

import type { AssistEvent, WorkflowGraph, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../../canvas/document.js'
import { assistedDocument } from './assistedDocument.js'

/**
 * Landing an AI edit (ui-workflow R30〔2026-12-21 重写〕, E25): a three-way
 * merge of the event's graph onto the live canvas, measured from the graph
 * the edit started from. The user's own concurrent work survives — a node
 * added or removed while the turn ran, a dragged position, a drawn edge —
 * and an edit whose delta cannot land is refused whole.
 */

const START: WorkflowGraphNode = { id: 'start', type: 'start', position: { x: 40, y: 40 }, inputs: [] }
const READ: WorkflowGraphNode = { id: 'read', type: 'tool', tool: 'read_file', params: { path: 'a' }, position: { x: 340, y: 40 } }
const SUMMARY: WorkflowGraphNode = { id: 'pack', type: 'llm', prompt: '总结', position: { x: 640, y: 40 } }

const RECEIPT_ADD = { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 }

function doc(graph: WorkflowGraph): EditorDocumentData {
  return { name: '周报', graph }
}

type AppliedEvent = Extract<AssistEvent, { type: 'assist.applied' }>

function applied(graph: WorkflowGraph, changedNodeIds: string[]): AppliedEvent {
  return { type: 'assist.applied', summary: '新增读取节点', changedNodeIds, receipt: RECEIPT_ADD, graph }
}

describe('assistedDocument', () => {
  it('adds the new nodes and edges of an edit that started from the same canvas', () => {
    const before = doc({ nodes: [START], edges: [] })
    const outcome = assistedDocument(
      before,
      applied({ nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }, ['read']),
      before.graph,
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'read'])
    expect(outcome.doc.graph.edges).toEqual([{ from: 'start', to: 'read' }])
    expect(outcome.doc.name).toBe('周报')
    expect(outcome.changedNodeIds).toEqual(['read'])
  })

  it('keeps a node the USER added while the turn ran', () => {
    const base = { nodes: [START], edges: [] }
    const note: WorkflowGraphNode = { id: 'mine', type: 'note', text: '我写的', position: { x: 40, y: 300 } }
    const live = doc({ nodes: [START, note], edges: [] })
    const outcome = assistedDocument(
      live,
      applied({ nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }, ['read']),
      base,
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    // The new node sits right after its upstream; the user's note stays where it was.
    expect(outcome.doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'read', 'mine'])
    expect(outcome.doc.graph.nodes.find((node) => node.id === 'mine')).toEqual(note)
  })

  it('does not resurrect a node the USER removed, and refuses the edge that needed it', () => {
    const base = { nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }
    const live = doc({ nodes: [START], edges: [] })
    const theirs = {
      nodes: [START, READ, SUMMARY],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'pack' },
      ],
    }
    // The added edge `read → pack` cannot land: `read` is gone. Refused whole.
    expect(assistedDocument(live, applied(theirs, ['pack']), base)).toEqual({ ok: false })
  })

  it('keeps an edge the USER drew while the turn ran', () => {
    const base = { nodes: [START, READ], edges: [] }
    const live = doc({ nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] })
    const outcome = assistedDocument(
      live,
      applied({ nodes: [START, READ, SUMMARY], edges: [{ from: 'read', to: 'pack' }] }, ['pack']),
      base,
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.edges).toEqual([{ from: 'start', to: 'read' }, { from: 'read', to: 'pack' }])
  })

  it('keeps the live position of a node the edit did not touch', () => {
    const base = { nodes: [START], edges: [] }
    const live = doc({ nodes: [{ ...START, position: { x: 900, y: 300 } }], edges: [] })
    const outcome = assistedDocument(
      live,
      applied({ nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }, ['read']),
      base,
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.nodes.find((node) => node.id === 'start')?.position).toEqual({ x: 900, y: 300 })
    expect(outcome.doc.graph.nodes.find((node) => node.id === 'read')?.position).toEqual({ x: 340, y: 40 })
  })

  it('takes the event version of a node the edit changed', () => {
    const base = { nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }
    const moved = { ...READ, position: { x: 500, y: 500 }, label: '读取' }
    const outcome = assistedDocument(doc(base), applied({ nodes: [START, moved], edges: base.edges }, ['read']), base)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.nodes.find((node) => node.id === 'read')).toMatchObject({
      position: { x: 500, y: 500 },
      label: '读取',
    })
  })

  it('removes a node the edit removed together with its edges', () => {
    const base = {
      nodes: [START, READ, SUMMARY],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'pack' },
      ],
    }
    const outcome = assistedDocument(doc(base), applied({ nodes: [START, SUMMARY], edges: [] }, ['read']), base)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'pack'])
    expect(outcome.doc.graph.edges).toEqual([])
  })

  it('places a new node after the node that precedes it in the event', () => {
    const base = { nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }
    const outcome = assistedDocument(
      doc(base),
      applied(
        {
          nodes: [START, SUMMARY, READ],
          edges: [
            { from: 'start', to: 'read' },
            { from: 'start', to: 'pack' },
            { from: 'pack', to: 'read' },
          ],
        },
        ['pack'],
      ),
      base,
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'pack', 'read'])
    expect(outcome.doc.graph.edges.map((edge) => edge.from + edge.to)).toEqual(['startread', 'startpack', 'packread'])
  })

  it('drops changed ids that are not on the canvas any more', () => {
    const before = doc({ nodes: [START], edges: [] })
    const outcome = assistedDocument(before, applied({ nodes: [START], edges: [] }, ['ghost']), before.graph)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.changedNodeIds).toEqual([])
  })

  it('refuses a graph that is not a workflow graph and leaves the document alone', () => {
    const before = doc({ nodes: [START], edges: [] })
    const snapshot = JSON.stringify(before)
    const bad = { ...applied({ nodes: [START], edges: [] }, []), graph: { nodes: [{ id: 'start', type: 'start' }] } }
    expect(assistedDocument(before, bad as unknown as AppliedEvent, before.graph)).toEqual({ ok: false })
    const badId = {
      ...applied({ nodes: [START], edges: [] }, []),
      graph: { nodes: [START, { id: 'Bad_Id', type: 'note', text: 'x' }], edges: [] },
    }
    expect(assistedDocument(before, badId as unknown as AppliedEvent, before.graph)).toEqual({ ok: false })
    const badEdge = {
      ...applied({ nodes: [START], edges: [] }, []),
      graph: { nodes: [START], edges: [{ from: 'start', to: 'read', fromPort: 'maybe' }] },
    }
    expect(assistedDocument(before, badEdge as unknown as AppliedEvent, before.graph)).toEqual({ ok: false })
    expect(JSON.stringify(before)).toBe(snapshot)
  })

  it('never mutates the live document or the base graph', () => {
    const base = { nodes: [START, READ], edges: [{ from: 'start', to: 'read' }] }
    const before = doc(base)
    const snapshot = JSON.stringify({ before, base })
    assistedDocument(before, applied({ nodes: [START, READ, SUMMARY], edges: [{ from: 'read', to: 'pack' }] }, ['pack']), base)
    expect(JSON.stringify({ before, base })).toBe(snapshot)
  })
})
