// Card W3 tests for the canvas adapter (ui-workflow R16/R19, example E17):
// node/edge shapes, handle mapping, error counts, the dashed failure edge,
// position rounding, and the graph → canvas → graph round trip.
import { describe, expect, it } from 'vitest'

import { canvasPositionToGraph, canvasToGraph, graphToCanvas, ELSE_HANDLE, SOURCE_HANDLE, TARGET_HANDLE, THEN_HANDLE } from './adapter.js'
import type { CanvasValidationIssue } from './adapter.js'
import type { WorkflowGraph } from '@infinia/v2-protocol'

/** The E17-ish graph: five positioned nodes, then/else wired, a goto. */
function e17Graph(): WorkflowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: 'File', required: true }], position: { x: 40, y: 40 } },
      { id: 'read', type: 'tool', tool: 'read-file', params: { path: '{{input.path}}' }, position: { x: 340, y: 40 } },
      {
        id: 'gate',
        type: 'condition',
        expr: { left: '{{input.mode}}', op: 'eq', right: 'strict' },
        position: { x: 640, y: 40 },
      },
      { id: 'strict', type: 'tool', tool: 'write-file', params: {}, position: { x: 940, y: 40 } },
      { id: 'quick', type: 'tool', tool: 'write-file', params: {}, position: { x: 940, y: 170 } },
      {
        id: 'risky',
        type: 'tool',
        tool: 'run-command',
        params: {},
        onFailure: { goto: 'read' },
        position: { x: 340, y: 300 },
      },
    ],
    edges: [
      { from: 'start', to: 'read' },
      { from: 'read', to: 'gate' },
      { from: 'gate', fromPort: 'then', to: 'strict' },
      { from: 'gate', fromPort: 'else', to: 'quick' },
    ],
  }
}

describe('graphToCanvas — nodes (E17/R19)', () => {
  it('projects each node with its kind as the xyflow type', () => {
    const { nodes } = graphToCanvas(e17Graph())
    expect(nodes.map((node) => node.id)).toEqual(['start', 'read', 'gate', 'strict', 'quick', 'risky'])
    expect(nodes.map((node) => node.type)).toEqual(['start', 'tool', 'condition', 'tool', 'tool', 'tool'])
  })

  it('carries the document node and keeps the position', () => {
    const { nodes } = graphToCanvas(e17Graph())
    const gate = nodes.find((node) => node.id === 'gate')
    expect(gate?.position).toEqual({ x: 640, y: 40 })
    expect(gate?.data?.node).toEqual(e17Graph().nodes.find((node) => node.id === 'gate'))
  })

  it('defaults missing positions to the origin', () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [] },
        { id: 'read', type: 'tool', tool: 'read-file', params: {}, position: { x: 340, y: 40 } },
      ],
      edges: [],
    }
    const { nodes } = graphToCanvas(graph)
    expect(nodes.find((node) => node.id === 'start')?.position).toEqual({ x: 0, y: 0 })
    expect(nodes.find((node) => node.id === 'read')?.position).toEqual({ x: 340, y: 40 })
  })

  it('counts validation issues per node and only with a nodeId', () => {
    const issues: CanvasValidationIssue[] = [
      { code: 'DANGLING_REF', message: 'references unknown node', nodeId: 'read' },
      { code: 'FORWARD_REF', message: 'not a predecessor', nodeId: 'read' },
      { code: 'CYCLE', message: 'global problem' },
    ]
    const { nodes } = graphToCanvas(e17Graph(), issues)
    expect(nodes.find((node) => node.id === 'read')?.data?.errorCount).toBe(2)
    expect(nodes.find((node) => node.id === 'start')?.data?.errorCount).toBe(0)
  })

  it('declares the card metrics and handle bounds so the canvas needs no measuring pass (W4/R16, E2 metrics)', () => {
    const { nodes } = graphToCanvas(e17Graph())
    // The declared width backs the content-sized card; the heights follow
    // each kind's chrome (tool/llm 76, start 76 + 20/input row, condition
    // 112, note 88).
    for (const node of nodes) {
      expect(node.width).toBe(240)
      const documentNode = node.data.node
      const expected =
        documentNode.type === 'condition'
          ? 112
          : documentNode.type === 'note'
            ? 88
            : documentNode.type === 'start'
              ? 76 + documentNode.inputs.length * 20
              : 76
      expect(node.height).toBe(expected)
    }
    // start/tool: one left target, one right source, vertically centered.
    const read = nodes.find((node) => node.id === 'read')
    expect(read?.handles).toEqual([
      { id: TARGET_HANDLE, x: 0, y: 38, position: 'left', type: 'target' },
      { id: SOURCE_HANDLE, x: 240, y: 38, position: 'right', type: 'source' },
    ])
    // condition: then at the top quarter, else at the bottom quarter.
    const gate = nodes.find((node) => node.id === 'gate')
    expect(gate?.handles).toEqual([
      { id: TARGET_HANDLE, x: 0, y: 56, position: 'left', type: 'target' },
      { id: THEN_HANDLE, x: 240, y: 28, position: 'right', type: 'source' },
      { id: ELSE_HANDLE, x: 240, y: 84, position: 'right', type: 'source' },
    ])
    // note: no handles at all (R16).
    const noteGraph: WorkflowGraph = {
      nodes: [{ id: 'memo', type: 'note', text: 'x', position: { x: 0, y: 0 } }],
      edges: [],
    }
    expect(graphToCanvas(noteGraph).nodes[0]?.handles).toEqual([])
  })
})

describe('graphToCanvas — edges (E17/R16)', () => {
  it('maps out edges to the source/target handles and stores the index', () => {
    const { edges } = graphToCanvas(e17Graph())
    const startToRead = edges.find((edge) => edge.source === 'start')
    expect(startToRead).toMatchObject({
      target: 'read',
      sourceHandle: SOURCE_HANDLE,
      targetHandle: TARGET_HANDLE,
      data: { index: 0 },
    })
    expect(startToRead?.id).toContain('start->read')
  })

  it('maps condition then/else edges to their source handles', () => {
    const { edges } = graphToCanvas(e17Graph())
    expect(edges.find((edge) => edge.data?.index === 2)).toMatchObject({
      source: 'gate',
      sourceHandle: THEN_HANDLE,
      target: 'strict',
    })
    expect(edges.find((edge) => edge.data?.index === 3)).toMatchObject({
      source: 'gate',
      sourceHandle: ELSE_HANDLE,
      target: 'quick',
    })
  })

  it('appends the onFailure goto as a dashed failure edge, not a document edge', () => {
    const { edges } = graphToCanvas(e17Graph())
    const failure = edges.find((edge) => edge.data?.kind === 'failure')
    expect(failure).toMatchObject({
      source: 'risky',
      target: 'read',
      sourceHandle: SOURCE_HANDLE,
      targetHandle: TARGET_HANDLE,
    })
    expect(failure?.style?.strokeDasharray).toBeTruthy()
    expect(failure?.data?.index).toBeUndefined()
    // Four document edges plus one failure edge.
    expect(edges.filter((edge) => edge.data?.kind !== 'failure').length).toBe(4)
  })

  it('skips edges whose endpoints are missing or notes', () => {
    const graph = e17Graph()
    const broken: WorkflowGraph = {
      nodes: graph.nodes,
      edges: [...graph.edges, { from: 'ghost', to: 'read' }, { from: 'read', to: 'nowhere' }],
    }
    const { edges } = graphToCanvas(broken)
    expect(edges.filter((edge) => edge.data?.kind !== 'failure').length).toBe(4)
  })
})

describe('canvasPositionToGraph', () => {
  it('rounds canvas pixels to document positions', () => {
    expect(canvasPositionToGraph({ x: 340.4, y: 169.6 })).toEqual({ x: 340, y: 170 })
    expect(canvasPositionToGraph({ x: -2.5, y: 0 })).toEqual({ x: -2, y: 0 })
  })
})

describe('round trip (graph → canvas → graph)', () => {
  it('keeps positions and edges', () => {
    const graph = e17Graph()
    const { nodes, edges } = graphToCanvas(graph)
    const back = canvasToGraph(nodes, edges)
    expect(back.nodes).toEqual(graph.nodes)
    expect(back.edges).toEqual(graph.edges)
  })

  it('round-trips note nodes too', () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
        { id: 'n', type: 'note', text: 'sticky', position: { x: 40, y: 300 } },
      ],
      edges: [],
    }
    const { nodes, edges } = graphToCanvas(graph)
    expect(nodes.find((node) => node.id === 'n')?.type).toBe('note')
    expect(canvasToGraph(nodes, edges)).toEqual(graph)
  })

  it('normalizes an explicit fromPort out to absent', () => {
    const graph = e17Graph()
    const explicitOut: WorkflowGraph = {
      nodes: graph.nodes,
      edges: [{ from: 'start', fromPort: 'out', to: 'read' }],
    }
    const { nodes, edges } = graphToCanvas(explicitOut)
    expect(canvasToGraph(nodes, edges).edges).toEqual([{ from: 'start', to: 'read' }])
  })

  it('drops failure edges on the way back', () => {
    const graph = e17Graph()
    const { nodes, edges } = graphToCanvas(graph)
    const back = canvasToGraph(nodes, edges)
    expect(back.edges.some((edge) => edge.from === 'risky')).toBe(false)
    expect(back.edges.length).toBe(4)
  })
})
