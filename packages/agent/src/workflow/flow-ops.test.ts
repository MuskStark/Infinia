import { describe, expect, it } from 'vitest'

import type { WorkflowGraph } from '@infinia/v2-protocol'

import { applyFlowOps, FLOW_OPS_MAX } from './flow-ops.js'
import type { ToolSchemaInfo } from './model.js'

/**
 * The copilot's canvas operations (specs/workflow R28, 2026-12-21 rewrite):
 * atomic application, the five op kinds, deterministic placement of
 * position-less additions, and the compiler as the final gate.
 */

const TOOLS: readonly ToolSchemaInfo[] = [
  { name: 'read_file', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'write_file', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
]

function startOnly(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 40, y: 40 },
        inputs: [{ id: 'path', type: 'string', label: '文件', required: true }],
      },
    ],
    edges: [],
  }
}

function reader(id: string, withPosition = true): Record<string, unknown> {
  return {
    id,
    type: 'tool',
    tool: 'read_file',
    params: { path: '{{input.path}}' },
    ...(withPosition ? { position: { x: 400, y: 80 } } : {}),
  }
}

describe('applyFlowOps', () => {
  it('adds a node without a position next to its upstream and connects it', () => {
    const result = applyFlowOps(
      [
        { op: 'add_node', node: reader('read', false) as never },
        { op: 'connect', from: 'start', to: 'read' },
      ],
      startOnly(),
      TOOLS,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const added = result.graph.nodes.find((node) => node.id === 'read')
    expect(added?.position).toEqual({ x: 340, y: 40 })
    expect(result.graph.edges).toEqual([{ from: 'start', to: 'read' }])
    expect(result.changedNodeIds).toEqual(['read'])
    expect(result.receipt).toEqual({ addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 })
  })

  it('keeps a position the model supplied and never mutates the input graph', () => {
    const input = startOnly()
    const snapshot = JSON.stringify(input)
    const result = applyFlowOps(
      [
        { op: 'add_node', node: reader('read') as never },
        { op: 'connect', from: 'start', to: 'read' },
      ],
      input,
      TOOLS,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.nodes.find((node) => node.id === 'read')?.position).toEqual({ x: 400, y: 80 })
    expect(JSON.stringify(input)).toBe(snapshot)
  })

  it('stacks position-less additions that share an anchor', () => {
    const graph: WorkflowGraph = {
      nodes: [...startOnly().nodes, reader('a') as never],
      edges: [{ from: 'start', to: 'a' }],
    }
    const result = applyFlowOps(
      [
        { op: 'add_node', node: reader('b', false) as never },
        { op: 'add_node', node: reader('c', false) as never },
        { op: 'connect', from: 'a', to: 'b' },
        { op: 'connect', from: 'a', to: 'c' },
      ],
      graph,
      TOOLS,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const at = (id: string): unknown => result.graph.nodes.find((node) => node.id === id)?.position
    expect(at('b')).toEqual({ x: 700, y: 80 })
    expect(at('c')).toEqual({ x: 700, y: 210 })
  })

  it('places a note with no edges below the bounding box', () => {
    const result = applyFlowOps([{ op: 'add_node', node: { id: 'n1', type: 'note', text: '待办' } }], startOnly(), TOOLS)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.nodes.find((node) => node.id === 'n1')?.position).toEqual({ x: 40, y: 170 })
  })

  it('updates a node through a compiler-valid merge', () => {
    const graph: WorkflowGraph = {
      nodes: [...startOnly().nodes, reader('read') as never],
      edges: [{ from: 'start', to: 'read' }],
    }
    const result = applyFlowOps(
      [{ op: 'update_node', id: 'read', fields: { label: '读取稿件', params: { path: '{{input.path}}' } } }],
      graph,
      TOOLS,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.nodes.find((node) => node.id === 'read')?.label).toBe('读取稿件')
    expect(result.receipt.updatedNodes).toBe(1)
  })

  it('removes a node together with its edges and reports the edge count', () => {
    const graph: WorkflowGraph = {
      nodes: [...startOnly().nodes, reader('a') as never, reader('b') as never],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
      ],
    }
    const result = applyFlowOps([{ op: 'remove_node', id: 'b' }], graph, TOOLS)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.nodes.map((node) => node.id)).toEqual(['start', 'a'])
    expect(result.graph.edges).toEqual([{ from: 'start', to: 'a' }])
    expect(result.receipt).toEqual({ addedNodes: 0, removedNodes: 1, updatedNodes: 0, addedEdges: 0, removedEdges: 1 })
  })

  it('refuses a removal that would strand a downstream node', () => {
    const graph: WorkflowGraph = {
      nodes: [...startOnly().nodes, reader('a') as never, reader('b') as never],
      edges: [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
      ],
    }
    const result = applyFlowOps([{ op: 'remove_node', id: 'a' }], graph, TOOLS)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]?.code).toBe('UNREACHABLE_NODE')
    expect(result.errors[0]?.nodeId).toBe('b')
  })

  it('disconnects one edge by its port when the target keeps another way in', () => {
    const graph: WorkflowGraph = {
      nodes: [
        ...startOnly().nodes,
        { id: 'c', type: 'condition', position: { x: 340, y: 40 }, expr: { left: '1', op: 'eq', right: '1' } },
        reader('a') as never,
      ],
      edges: [
        { from: 'start', to: 'c' },
        { from: 'c', fromPort: 'then', to: 'a' },
        { from: 'start', to: 'a' },
      ],
    }
    const result = applyFlowOps([{ op: 'disconnect', from: 'c', to: 'a', fromPort: 'then' }], graph, TOOLS)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.edges).toEqual([
      { from: 'start', to: 'c' },
      { from: 'start', to: 'a' },
    ])
  })

  it('rejects the whole call when any operation fails and leaves nothing applied', () => {
    const cases: readonly [readonly unknown[], string][] = [
      [[{ op: 'add_node', node: reader('start') as never }], 'DUPLICATE_NODE_ID'],
      [[{ op: 'connect', from: 'start', to: 'ghost' }], 'NODE_MISSING'],
      [[{ op: 'update_node', id: 'ghost', fields: {} }], 'NODE_MISSING'],
      [[{ op: 'remove_node', id: 'ghost' }], 'NODE_MISSING'],
      [[{ op: 'add_node', node: { id: 'n1', type: 'note', text: 'x' } }, { op: 'connect', from: 'n1', to: 'start' }], 'BAD_OP'],
      [[{ op: 'connect', from: 'start', to: 'start' }], 'BAD_OP'],
      [[{ op: 'connect', from: 'start', to: 'start', fromPort: 'then' }], 'BAD_OP'],
      [[{ op: 'update_node', id: 'start', fields: { type: 'note' } }], 'BAD_OP'],
      [[{ op: 'update_node', id: 'start', fields: { inputs: 'nope' } }], 'BAD_OP'],
      [[{ op: 'add_node', node: reader('a', false) as never }, { op: 'add_node', node: reader('a', false) as never }], 'DUPLICATE_NODE_ID'],
      [[], 'BAD_OPS'],
      [[{ op: 'teleport' }], 'BAD_OPS'],
      [Array.from({ length: FLOW_OPS_MAX + 1 }, () => ({ op: 'remove_node', id: 'start' })), 'BAD_OPS'],
    ]
    for (const [ops, code] of cases) {
      const input = startOnly()
      const result = applyFlowOps(ops, input, TOOLS)
      expect(result.ok, JSON.stringify(ops)).toBe(false)
      if (result.ok) continue
      expect(result.errors[0]?.code, JSON.stringify(ops)).toBe(code)
      expect(JSON.stringify(input)).toBe(JSON.stringify(startOnly()))
    }
  })

  it('rejects a graph the compiler refuses, even when every op is well formed', () => {
    const cases: readonly [readonly unknown[], string][] = [
      // A tool outside the catalog.
      [[{ op: 'add_node', node: { id: 'x', type: 'tool', tool: 'nope', params: {} } }], 'UNKNOWN_TOOL'],
      // A tool node missing a required parameter.
      [[{ op: 'add_node', node: { id: 'x', type: 'tool', tool: 'read_file', params: {} } }], 'MISSING_PARAM'],
      // A parameter the tool does not declare.
      [
        [
          { op: 'add_node', node: { id: 'x', type: 'tool', tool: 'read_file', params: { path: 'a', zzz: 1 } } },
          { op: 'connect', from: 'start', to: 'x' },
        ],
        'UNKNOWN_PARAM',
      ],
      // Removing the only start node.
      [[{ op: 'remove_node', id: 'start' }], 'NO_START'],
      // A disconnected addition (every executable node must be reachable).
      [[{ op: 'add_node', node: reader('loose') as never }], 'UNREACHABLE_NODE'],
      // A cycle.
      [
        [
          { op: 'add_node', node: reader('x', false) as never },
          { op: 'connect', from: 'start', to: 'x' },
          { op: 'connect', from: 'x', to: 'start' },
        ],
        'CYCLE',
      ],
    ]
    for (const [ops, code] of cases) {
      const result = applyFlowOps(ops, startOnly(), TOOLS)
      expect(result.ok, JSON.stringify(ops)).toBe(false)
      if (result.ok) continue
      expect(result.errors[0]?.code, JSON.stringify(ops)).toBe(code)
    }
  })

  it('keeps editing possible on a canvas that already carries diagnostics', () => {
    // The user's draft has an unconnected tool node; the copilot may still
    // add and connect other nodes, and may even fix the stray one.
    const draft: WorkflowGraph = {
      nodes: [...startOnly().nodes, reader('stray') as never],
      edges: [],
    }
    const fix = applyFlowOps([{ op: 'connect', from: 'start', to: 'stray' }], draft, TOOLS)
    expect(fix.ok).toBe(true)
    const add = applyFlowOps(
      [
        { op: 'add_node', node: reader('x', false) as never },
        { op: 'connect', from: 'start', to: 'x' },
      ],
      draft,
      TOOLS,
    )
    expect(add.ok).toBe(true)
    if (!add.ok) return
    expect(add.graph.edges).toEqual([{ from: 'start', to: 'x' }])
  })
})
