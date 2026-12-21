/*
 * Unit tests of the builder's pure helpers (card E2): the implicit-edge
 * rule of the node patch (an exact `{{nodes.<id>.…}}` reference adds the
 * edge in the same document, port from defaultPortOf, only when legal) and
 * the seeded tool params.
 */
import { describe, expect, it } from 'vitest'
import type { WorkflowGraph } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'
import { patchWithImplicitEdges, referenceNodeIdOf } from './implicitEdge.js'
import { seededParams } from './useAddNode.js'

function docOf(graph: WorkflowGraph): EditorDocumentData {
  return { name: 't', graph }
}

const TOOL_AND_CONDITION: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [], position: { x: 0, y: 0 } },
    { id: 'read', type: 'tool', tool: 'read-file', params: {}, position: { x: 10, y: 0 } },
    { id: 'gate', type: 'condition', expr: { left: '', op: 'eq', right: '' }, position: { x: 20, y: 0 } },
    { id: 'memo', type: 'note', text: '', position: { x: 30, y: 0 } },
  ],
  edges: [],
}

describe('patchWithImplicitEdges — the reference edge of an inspector patch (card E3 rule)', () => {
  it('adds an edge from the referenced node in the same document', () => {
    const doc = patchWithImplicitEdges(docOf(TOOL_AND_CONDITION), 'gate', {
      expr: { left: '{{nodes.read.output}}', op: 'eq', right: 'ok' },
    })
    expect(doc.graph.edges).toContainEqual({ from: 'read', to: 'gate' })
    // The patch itself landed too.
    const gate = doc.graph.nodes.find((node) => node.id === 'gate')
    expect(gate).toMatchObject({ expr: { left: '{{nodes.read.output}}' } })
  })

  it('uses the first free branch port of a condition source', () => {
    const doc = patchWithImplicitEdges(docOf(TOOL_AND_CONDITION), 'read', {
      params: { path: '{{nodes.gate.output}}' },
    })
    expect(doc.graph.edges).toContainEqual({ from: 'gate', fromPort: 'then', to: 'read' })
  })

  it('skips the edge when one already exists, when illegal, or for non-references', () => {
    const base = docOf({
      ...TOOL_AND_CONDITION,
      edges: [{ from: 'read', to: 'gate' }],
    })
    const kept = patchWithImplicitEdges(base, 'gate', {
      expr: { left: '{{nodes.read.output}}', op: 'eq', right: '' },
    })
    expect(kept.graph.edges.length).toBe(1)
    // A note target is illegal — no edge, no error.
    const noted = patchWithImplicitEdges(docOf(TOOL_AND_CONDITION), 'memo', {
      text: 'see {{nodes.read.output}}',
    })
    // Note text is not a NodePatch field the rule scans; nothing changed.
    expect(noted.graph.edges.length).toBe(0)
    // A manual value never implies an edge.
    const manual = patchWithImplicitEdges(docOf(TOOL_AND_CONDITION), 'gate', {
      expr: { left: 'plain text', op: 'eq', right: '{{input.path}}' },
    })
    expect(manual.graph.edges.length).toBe(0)
  })

  it('referenceNodeIdOf reads the exact-reference grammar only', () => {
    expect(referenceNodeIdOf('{{nodes.read.output.text}}')).toBe('read')
    expect(referenceNodeIdOf('{{input.path}}')).toBeNull()
    expect(referenceNodeIdOf('a {{nodes.read.output}} b')).toBeNull()
    expect(referenceNodeIdOf(undefined)).toBeNull()
  })
})

describe('seededParams — the default params of a palette tool', () => {
  it('seeds each required param with its schema default or a typed empty', () => {
    expect(
      seededParams({
        type: 'object',
        properties: {
          path: { type: 'string', default: '/tmp/a.md' },
          count: { type: 'number' },
          deep: { type: 'object' },
          list: { type: 'array' },
          flag: { type: 'boolean' },
        },
        required: ['count', 'deep', 'list', 'flag'],
      }),
    ).toEqual({ count: 0, deep: {}, list: [], flag: false })
    // A listed property that carries a default is not required from the user
    // (the tool fills it) — it is neither seeded nor counted as missing.
    expect(seededParams({ type: 'object', properties: { offset: { type: 'number', default: 0 } }, required: ['offset'] })).toEqual({})
    expect(seededParams(null)).toEqual({})
  })
})
