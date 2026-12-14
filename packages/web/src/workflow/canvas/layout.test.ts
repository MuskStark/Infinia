// Card W3 tests for the auto layout (ui-workflow R21, example E21): longest
// path layers from start, id order inside a layer, the 300/130/(40,40)
// geometry, the trailing group for unreachable nodes, and the "some
// positions ⇒ not re-laid-out" gate.
import { describe, expect, it } from 'vitest'

import { LAYOUT_COLUMN_PITCH, LAYOUT_ORIGIN_X, LAYOUT_ORIGIN_Y, LAYOUT_ROW_PITCH, autoLayout, needsAutoLayout } from './layout.js'
import type { EditorDocumentData } from './document.js'

/** start → a and start → b, both joining into join (the E7 shape). */
function fanInDoc(): EditorDocumentData {
  return {
    name: 'Fan-in',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'b', type: 'tool', tool: 'read-file', params: { path: 'b.txt' } },
        { id: 'a', type: 'tool', tool: 'read-file', params: { path: 'a.txt' } },
        { id: 'join', type: 'tool', tool: 'write-file', params: {} },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'start', to: 'b' },
        { from: 'a', to: 'join' },
        { from: 'b', to: 'join' },
      ],
    },
  }
}

describe('needsAutoLayout (R21 gate)', () => {
  it('is true when no node has a position (import/template graphs)', () => {
    expect(needsAutoLayout(fanInDoc().graph)).toBe(true)
  })

  it('is false when any node has a position (E21 反例)', () => {
    const graph = fanInDoc().graph
    const somePositions = {
      ...graph,
      nodes: graph.nodes.map((node) => (node.id === 'a' ? { ...node, position: { x: 1, y: 1 } } : node)),
    }
    expect(needsAutoLayout(somePositions)).toBe(false)
  })
})

describe('autoLayout (E21)', () => {
  it('layers by longest path: start at column 0, downstream at 1, join at 2', () => {
    const laidOut = autoLayout(fanInDoc())
    const positionOf = (id: string): { x: number; y: number } | undefined =>
      laidOut.graph.nodes.find((node) => node.id === id)?.position

    expect(positionOf('start')).toEqual({ x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y })
    // Layer 1 orders by id: a above b.
    expect(positionOf('a')).toEqual({ x: LAYOUT_ORIGIN_X + LAYOUT_COLUMN_PITCH, y: LAYOUT_ORIGIN_Y })
    expect(positionOf('b')).toEqual({
      x: LAYOUT_ORIGIN_X + LAYOUT_COLUMN_PITCH,
      y: LAYOUT_ORIGIN_Y + LAYOUT_ROW_PITCH,
    })
    expect(positionOf('join')).toEqual({ x: LAYOUT_ORIGIN_X + 2 * LAYOUT_COLUMN_PITCH, y: LAYOUT_ORIGIN_Y })
  })

  it('takes the longest branch, not the first edge (depth over order)', () => {
    const doc: EditorDocumentData = {
      name: 'Chain',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'one', type: 'tool', tool: 'read-file', params: {} },
          { id: 'two', type: 'tool', tool: 'read-file', params: {} },
          { id: 'three', type: 'tool', tool: 'write-file', params: {} },
          { id: 'side', type: 'tool', tool: 'write-file', params: {} },
        ],
        edges: [
          { from: 'start', to: 'one' },
          { from: 'one', to: 'two' },
          { from: 'two', to: 'three' },
          { from: 'start', to: 'side' },
        ],
      },
    }
    const positionOf = (id: string): { x: number; y: number } | undefined =>
      autoLayout(doc).graph.nodes.find((node) => node.id === id)?.position
    // side has only start as source: layer 1, despite sibling chain depth 3.
    expect(positionOf('side')?.x).toBe(LAYOUT_ORIGIN_X + LAYOUT_COLUMN_PITCH)
    expect(positionOf('three')?.x).toBe(LAYOUT_ORIGIN_X + 3 * LAYOUT_COLUMN_PITCH)
  })

  it('places nodes unreachable from start after the deepest layer, in id order', () => {
    const doc: EditorDocumentData = {
      name: 'Loose',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'zeta', type: 'note', text: 'loose note' },
          { id: 'alpha', type: 'tool', tool: 'read-file', params: {} },
          { id: 'near', type: 'tool', tool: 'write-file', params: {} },
        ],
        edges: [{ from: 'start', to: 'near' }],
      },
    }
    const positionOf = (id: string): { x: number; y: number } | undefined =>
      autoLayout(doc).graph.nodes.find((node) => node.id === id)?.position
    // start/near occupy layers 0/1; the trailing nodes follow at layers 2/3
    // in id order (alpha before zeta), one layer each.
    expect(positionOf('alpha')).toEqual({ x: LAYOUT_ORIGIN_X + 2 * LAYOUT_COLUMN_PITCH, y: LAYOUT_ORIGIN_Y })
    expect(positionOf('zeta')).toEqual({
      x: LAYOUT_ORIGIN_X + 3 * LAYOUT_COLUMN_PITCH,
      y: LAYOUT_ORIGIN_Y,
    })
  })

  it('sorts ids inside a layer by code points (a < a- < ab)', () => {
    const tool = (id: string) => ({
      id,
      type: 'tool' as const,
      tool: 'write-file',
      params: {},
    })
    const doc: EditorDocumentData = {
      name: 'Order',
      graph: {
        nodes: [{ id: 'start', type: 'start', inputs: [] }, tool('ab'), tool('a-b'), tool('a')],
        edges: [
          { from: 'start', to: 'a' },
          { from: 'start', to: 'a-b' },
          { from: 'start', to: 'ab' },
        ],
      },
    }
    const laidOut = autoLayout(doc)
    const rows = laidOut.graph.nodes
      .filter((node) => node.id !== 'start')
      .map((node) => ({ id: node.id, y: node.position?.y }))
      .sort((x, y) => (x.y ?? 0) - (y.y ?? 0))
      .map((entry) => entry.id)
    expect(rows).toEqual(['a', 'a-b', 'ab'])
  })

  it('lays out a start-only graph without changes to the node list', () => {
    const doc: EditorDocumentData = {
      name: 'Empty',
      graph: { nodes: [{ id: 'start', type: 'start', inputs: [] }], edges: [] },
    }
    const laidOut = autoLayout(doc)
    expect(laidOut.graph.nodes.length).toBe(1)
    expect(laidOut.graph.nodes[0]?.position).toEqual({ x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y })
    expect(laidOut.graph.edges).toEqual([])
  })

  it('returns a new document and leaves the input untouched', () => {
    const doc = fanInDoc()
    const snapshot = JSON.stringify(doc)
    const laidOut = autoLayout(doc)
    expect(laidOut).not.toBe(doc)
    expect(JSON.stringify(doc)).toBe(snapshot)
    expect(laidOut.graph.nodes.every((node) => node.position !== undefined)).toBe(true)
    expect(needsAutoLayout(laidOut.graph)).toBe(false)
  })

  it('positions every node even without a start node (trailing from layer 0)', () => {
    const doc: EditorDocumentData = {
      name: 'No start',
      graph: {
        nodes: [
          { id: 'b', type: 'tool', tool: 'read-file', params: {} },
          { id: 'a', type: 'tool', tool: 'read-file', params: {} },
        ],
        edges: [],
      },
    }
    const positionOf = (id: string): { x: number; y: number } | undefined =>
      autoLayout(doc).graph.nodes.find((node) => node.id === id)?.position
    expect(positionOf('a')).toEqual({ x: LAYOUT_ORIGIN_X, y: LAYOUT_ORIGIN_Y })
    expect(positionOf('b')).toEqual({ x: LAYOUT_ORIGIN_X + LAYOUT_COLUMN_PITCH, y: LAYOUT_ORIGIN_Y })
  })
})
