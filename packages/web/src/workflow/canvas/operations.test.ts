// Card W3 tests for the document operations (ui-workflow R17, example E18;
// S-10 R3 cycle rule with goto edges): every refusal code, the id scheme,
// duplicate/remove selection semantics, and purity of the inputs.
import { describe, expect, it } from 'vitest'

import {
  addEdge,
  addNode,
  canConnect,
  duplicateSelection,
  moveNode,
  removeEdge,
  removeNode,
  removeSelection,
  updateNode,
} from './operations.js'
import type { EditorDocumentData } from './document.js'

/** The E18-ish canvas: start → A, A → B, plus a note N and a condition C. */
function canvasDoc(): EditorDocumentData {
  return {
    name: 'Route',
    graph: {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'a', type: 'tool', tool: 'read-file', params: {} },
        { id: 'b', type: 'tool', tool: 'write-file', params: {} },
        { id: 'n', type: 'note', text: 'sticky' },
        { id: 'c', type: 'condition', expr: { left: '{{input.mode}}', op: 'eq', right: 'strict' } },
      ],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
      ],
    },
  }
}

describe('canConnect — the R17 refusals (E18)', () => {
  it('accepts a legal tool → tool edge', () => {
    expect(canConnect(canvasDoc(), 'a', undefined, 'c')).toBeNull()
    expect(canConnect(canvasDoc(), 'a', 'out', 'c')).toBeNull()
  })

  it('refuses both directions into and out of a note (EDGE_TO_NOTE)', () => {
    expect(canConnect(canvasDoc(), 'a', undefined, 'n')).toBe('EDGE_TO_NOTE')
    expect(canConnect(canvasDoc(), 'n', undefined, 'b')).toBe('EDGE_TO_NOTE')
  })

  it('refuses a self edge (EDGE_TO_SELF)', () => {
    expect(canConnect(canvasDoc(), 'a', undefined, 'a')).toBe('EDGE_TO_SELF')
  })

  it('refuses a bad port for the source kind (FROM_PORT_UNKNOWN)', () => {
    expect(canConnect(canvasDoc(), 'a', 'then', 'c')).toBe('FROM_PORT_UNKNOWN')
    // A condition edge must declare its port.
    expect(canConnect(canvasDoc(), 'c', undefined, 'b')).toBe('FROM_PORT_UNKNOWN')
  })

  it('refuses a second target on the same condition port (PORT_TAKEN)', () => {
    const doc: EditorDocumentData = {
      name: 'Branch',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'a', type: 'tool', tool: 'read-file', params: {} },
          { id: 'b', type: 'tool', tool: 'write-file', params: {} },
          { id: 'd', type: 'tool', tool: 'write-file', params: {} },
          { id: 'c', type: 'condition', expr: { left: '{{input.mode}}', op: 'eq', right: 'strict' } },
        ],
        edges: [{ from: 'start', to: 'a' }],
      },
    }
    expect(addEdge(doc, 'c', 'then', 'b').error).toBeUndefined()
    const withThen = addEdge(doc, 'c', 'then', 'b').doc
    expect(canConnect(withThen, 'c', 'then', 'd')).toBe('PORT_TAKEN')
    // The other port is still free.
    expect(canConnect(withThen, 'c', 'else', 'd')).toBeNull()
  })

  it('refuses edges that close a cycle along document edges (EDGE_CYCLE, S-10 R3)', () => {
    expect(canConnect(canvasDoc(), 'b', undefined, 'a')).toBe('EDGE_CYCLE')
    // Into the start node the more specific refusal wins: it has no input at all.
    expect(canConnect(canvasDoc(), 'b', undefined, 'start')).toBe('EDGE_TO_START')
  })

  it('counts implicit goto edges when detecting cycles (S-10 R3)', () => {
    const doc: EditorDocumentData = {
      name: 'Recovery',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'p', type: 'tool', tool: 'write-file', params: {} },
          { id: 'q', type: 'tool', tool: 'run-command', params: {}, onFailure: { goto: 'p' } },
        ],
        edges: [{ from: 'start', to: 'q' }],
      },
    }
    // q's failure goto runs to p, so wiring p → q closes p → q ⇒ p.
    expect(canConnect(doc, 'p', undefined, 'q')).toBe('EDGE_CYCLE')
    // Without the goto the same wiring is legal.
    const withoutGoto: EditorDocumentData = {
      name: doc.name,
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'p', type: 'tool', tool: 'write-file', params: {} },
          { id: 'q', type: 'tool', tool: 'run-command', params: {} },
        ],
        edges: [{ from: 'start', to: 'q' }],
      },
    }
    // S-10 E7: a node may receive several incoming edges (fan-in).
    expect(canConnect(withoutGoto, 'p', undefined, 'q')).toBeNull()
  })

  it('an AI generation node is a legal source; the start node is never a target', () => {
    const doc: EditorDocumentData = {
      name: 'd',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'gen', type: 'llm', prompt: 'Summarise' },
          { id: 'w', type: 'tool', tool: 'write-file', params: {} },
        ],
        edges: [],
      },
    }
    expect(canConnect(doc, 'gen', undefined, 'w')).toBeNull()
    expect(canConnect(doc, 'w', undefined, 'start')).toBe('EDGE_TO_START')
  })

  it('refuses endpoints that are not in the graph (UNKNOWN_NODE)', () => {
    expect(canConnect(canvasDoc(), 'ghost', undefined, 'a')).toBe('UNKNOWN_NODE')
    expect(canConnect(canvasDoc(), 'a', undefined, 'ghost')).toBe('UNKNOWN_NODE')
  })
})

describe('addEdge', () => {
  it('appends the edge, storing condition ports and omitting `out`', () => {
    let doc: EditorDocumentData = {
      name: 'Branch',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'c', type: 'condition', expr: { left: 'x', op: 'eq', right: 'y' } },
          { id: 'd', type: 'tool', tool: 'write-file', params: {} },
          { id: 'e', type: 'tool', tool: 'write-file', params: {} },
        ],
        edges: [],
      },
    }
    doc = addEdge(doc, 'c', 'then', 'd').doc
    expect(doc.graph.edges[0]).toEqual({ from: 'c', fromPort: 'then', to: 'd' })
    doc = addEdge(doc, 'start', 'out', 'e').doc
    expect(doc.graph.edges[1]).toEqual({ from: 'start', to: 'e' })
  })

  it('returns the refusal code and leaves the document alone (E18)', () => {
    const doc = canvasDoc()
    const result = addEdge(doc, 'a', undefined, 'n')
    expect(result.error).toBe('EDGE_TO_NOTE')
    expect(result.doc).toBe(doc)
  })
})

describe('addNode — the id scheme', () => {
  it('continues a taken id with -2, -3, … (b → b-2)', () => {
    let doc = canvasDoc()
    doc = addNode(doc, 'tool', { x: 10, y: 10 }, 'a').doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('a-2')
    doc = addNode(doc, 'tool', { x: 20, y: 20 }, 'a').doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('a-3')
  })

  it('falls back to the type name when no id is requested', () => {
    let doc = canvasDoc()
    doc = addNode(doc, 'tool', { x: 0, y: 0 }).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('tool')
    doc = addNode(doc, 'note', { x: 1, y: 1 }).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('note')
    doc = addNode(doc, 'note', { x: 2, y: 2 }).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('note-2')
  })

  it('creates the default body per kind at the requested position', () => {
    const doc = addNode(canvasDoc(), 'condition', { x: 40, y: 80 }, 'gate').doc
    const gate = doc.graph.nodes.at(-1)
    expect(gate).toEqual({
      id: 'gate',
      type: 'condition',
      expr: { left: '', op: 'eq', right: '' },
      position: { x: 40, y: 80 },
    })
  })
})

describe('updateNode / moveNode', () => {
  it('patches only the given fields, keeping the kind', () => {
    const doc = updateNode(canvasDoc(), 'b', { label: 'Save', timeoutMs: 5000 }).doc
    const b = doc.graph.nodes.find((node) => node.id === 'b')
    expect(b?.label).toBe('Save')
    if (b?.type === 'tool') expect(b.timeoutMs).toBe(5000)
    // Other nodes untouched.
    expect(doc.graph.nodes.find((node) => node.id === 'a')?.label).toBeUndefined()
  })

  it('patches a note text and a start field list', () => {
    const doc = updateNode(canvasDoc(), 'n', { text: 'remember' }).doc
    expect(doc.graph.nodes.find((node) => node.id === 'n')).toMatchObject({ text: 'remember' })
    const withInputs = updateNode(canvasDoc(), 'start', {
      inputs: [{ id: 'path', type: 'string', label: 'File', required: true }],
    }).doc
    expect(withInputs.graph.nodes.find((node) => node.id === 'start')).toMatchObject({
      inputs: [{ id: 'path' }],
    })
  })

  it('moves one node and reports unknown ids', () => {
    const doc = moveNode(canvasDoc(), 'a', { x: 340, y: 170 }).doc
    expect(doc.graph.nodes.find((node) => node.id === 'a')?.position).toEqual({ x: 340, y: 170 })
    expect(moveNode(canvasDoc(), 'ghost', { x: 0, y: 0 }).error).toBe('UNKNOWN_NODE')
  })
})

describe('removeNode', () => {
  it('refuses start with START_REQUIRED (R17)', () => {
    const doc = canvasDoc()
    const result = removeNode(doc, 'start')
    expect(result.error).toBe('START_REQUIRED')
    expect(result.doc).toBe(doc)
  })

  it('removes the node and every edge touching it', () => {
    const doc = removeNode(canvasDoc(), 'a').doc
    expect(doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'b', 'n', 'c'])
    expect(doc.graph.edges).toEqual([])
  })

  it('keeps other edges when removing an endpoint-free node', () => {
    const doc = removeNode(canvasDoc(), 'n').doc
    expect(doc.graph.edges.length).toBe(2)
  })
})

describe('removeEdge', () => {
  it('removes by index and rejects bad indexes', () => {
    const doc = removeEdge(canvasDoc(), 1).doc
    expect(doc.graph.edges).toEqual([{ from: 'start', to: 'a' }])
    expect(removeEdge(canvasDoc(), 2).error).toBe('UNKNOWN_EDGE')
    expect(removeEdge(canvasDoc(), -1).error).toBe('UNKNOWN_EDGE')
  })
})

describe('duplicateSelection (⌘/Ctrl+D, R17)', () => {
  it('refuses a selection that contains the start node (START_REQUIRED)', () => {
    const doc: EditorDocumentData = {
      name: 'd',
      graph: {
        nodes: [
          { id: 'start', type: 'start', inputs: [] },
          { id: 'a', type: 'note', text: 'n' },
        ],
        edges: [],
      },
    }
    expect(duplicateSelection(doc, ['start', 'a'])).toEqual({ doc, error: 'START_REQUIRED' })
  })

  it('copies one node as <id>-copy shifted +32/+32 with no edges', () => {
    const withPosition: EditorDocumentData = {
      ...canvasDoc(),
      graph: {
        ...canvasDoc().graph,
        nodes: canvasDoc().graph.nodes.map((node) =>
          node.id === 'a' ? { ...node, position: { x: 340, y: 40 } } : node,
        ),
      },
    }
    const result = duplicateSelection(withPosition, ['a'])
    expect(result.error).toBeUndefined()
    const copy = result.doc.graph.nodes.find((node) => node.id === 'a-copy')
    expect(copy).toMatchObject({ type: 'tool', tool: 'read-file', position: { x: 372, y: 72 } })
    expect(result.doc.graph.edges.length).toBe(2) // no edges for the copy
  })

  it('numbers repeated copies -copy-2, -copy-3 …', () => {
    let doc = duplicateSelection(canvasDoc(), ['a']).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('a-copy')
    doc = duplicateSelection(doc, ['a']).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('a-copy-2')
    // The rule is per source id: a copy of `a-copy` is `a-copy-copy`.
    doc = duplicateSelection(doc, ['a-copy']).doc
    expect(doc.graph.nodes.at(-1)?.id).toBe('a-copy-copy')
  })

  it('duplicates several nodes at once without cross edges', () => {
    const result = duplicateSelection(canvasDoc(), ['a', 'b'])
    expect(result.doc.graph.nodes.map((node) => node.id)).toEqual([
      'start',
      'a',
      'b',
      'n',
      'c',
      'a-copy',
      'b-copy',
    ])
  })

  it('refuses a selection containing an unknown id without partial copies', () => {
    const doc = canvasDoc()
    const result = duplicateSelection(doc, ['a', 'ghost'])
    expect(result.error).toBe('UNKNOWN_NODE')
    expect(result.doc).toBe(doc)
  })
})

describe('removeSelection (框选 + Delete, R17)', () => {
  it('is all-or-nothing when the selection contains start', () => {
    const doc = canvasDoc()
    const result = removeSelection(doc, ['a', 'start'])
    expect(result.error).toBe('START_REQUIRED')
    expect(result.doc).toBe(doc)
  })

  it('removes the selection and all its edges', () => {
    const result = removeSelection(canvasDoc(), ['a', 'b'])
    expect(result.error).toBeUndefined()
    expect(result.doc.graph.nodes.map((node) => node.id)).toEqual(['start', 'n', 'c'])
    expect(result.doc.graph.edges).toEqual([])
  })

  it('still refuses when start is selected alongside nothing else', () => {
    expect(removeSelection(canvasDoc(), ['start']).error).toBe('START_REQUIRED')
  })
})

describe('purity', () => {
  it('never mutates the input document', () => {
    const doc = canvasDoc()
    const snapshot = JSON.stringify(doc)
    addNode(doc, 'tool', { x: 0, y: 0 }, 'x')
    addEdge(doc, 'a', undefined, 'c')
    updateNode(doc, 'n', { text: 'changed' })
    moveNode(doc, 'a', { x: 1, y: 1 })
    removeNode(doc, 'b')
    duplicateSelection(doc, ['a'])
    removeSelection(doc, ['b'])
    expect(JSON.stringify(doc)).toBe(snapshot)
  })
})
