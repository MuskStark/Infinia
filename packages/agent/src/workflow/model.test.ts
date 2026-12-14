import { describe, expect, it } from 'vitest'

import { parseWorkflowDocument, readRawGraph } from './model.js'

// S-10 §文档格式: the `.ipk` document envelope. parseWorkflowDocument answers
// the three import questions (is it JSON / does the kind match / is the
// specVersion supported); full graph validation is validateWorkflow's job and
// tool existence is the engine's (it owns the tool directory).

const GRAPH = {
  nodes: [{ id: 'start', type: 'start', inputs: [] }],
  edges: [],
}

const DOC = JSON.stringify({
  kind: 'infinia-workflow',
  specVersion: 1,
  name: '周报',
  graph: GRAPH,
})

describe('parseWorkflowDocument', () => {
  it('accepts a well-formed document and passes the graph through', () => {
    const result = parseWorkflowDocument(DOC)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.document.kind).toBe('infinia-workflow')
      expect(result.document.specVersion).toBe(1)
      expect(result.document.name).toBe('周报')
      expect(result.document.graph).toEqual(GRAPH)
    }
  })

  it('accepts an optional exportedAt field', () => {
    const result = parseWorkflowDocument(
      JSON.stringify({
        kind: 'infinia-workflow',
        specVersion: 1,
        name: 'x',
        exportedAt: '2026-12-03T00:00:00.000Z',
        graph: GRAPH,
      }),
    )
    expect(result.ok).toBe(true)
  })

  it('rejects text that is not JSON (reason not-json)', () => {
    const result = parseWorkflowDocument('{not json')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('not-json')
  })

  it('rejects a wrong kind (reason bad-kind)', () => {
    const result = parseWorkflowDocument(
      JSON.stringify({ kind: 'other-product', specVersion: 1, name: 'x', graph: GRAPH }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('bad-kind')
  })

  it('rejects an unsupported specVersion (reason bad-spec-version)', () => {
    const result = parseWorkflowDocument(
      JSON.stringify({ kind: 'infinia-workflow', specVersion: 2, name: 'x', graph: GRAPH }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe('bad-spec-version')
  })

  it('rejects a JSON value without the envelope shape (reason bad-shape)', () => {
    for (const text of ['"just a string"', '[1,2]', '{"kind":"infinia-workflow","specVersion":1}', DOC.replace('"周报"', '3')]) {
      const result = parseWorkflowDocument(text)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.reason).toBe('bad-shape')
    }
  })
})

describe('readRawGraph', () => {
  it('reads nodes and edges entries and flags unreadable entries as null', () => {
    const raw = readRawGraph({ nodes: [{ id: 'a', type: 'note', text: '' }, 42], edges: [{ from: 'a', to: 'b' }] })
    expect(raw).not.toBeNull()
    if (raw !== null) {
      expect(raw.nodes).toHaveLength(2)
      expect(raw.nodes[1]?.data).toBeNull()
      expect(raw.edges[0]?.data).toEqual({ from: 'a', to: 'b' })
    }
  })

  it('returns null for anything without nodes and edges arrays', () => {
    expect(readRawGraph(null)).toBeNull()
    expect(readRawGraph('x')).toBeNull()
    expect(readRawGraph({})).toBeNull()
    expect(readRawGraph({ nodes: 'x', edges: [] })).toBeNull()
    expect(readRawGraph({ nodes: [], edges: {} })).toBeNull()
  })
})
