import { describe, expect, it } from 'vitest'

import {
  WORKFLOW_GRAPH_KIND,
  WORKFLOW_GRAPH_MAX_EDGES,
  WORKFLOW_GRAPH_MAX_NODES,
  WORKFLOW_GRAPH_SPEC_VERSION,
  WorkflowGraphConditionOps,
  WorkflowGraphDocumentSchema,
  WorkflowGraphEdgeSchema,
  WorkflowGraphFieldDefSchema,
  WorkflowGraphLlmNodeSchema,
  WorkflowGraphNodeSchema,
  WorkflowGraphSchema,
} from './workflow-graph.js'

// S-10 §图模型: node/edge/position shapes, the nine start field types, the
// onFailure strategies and the `{kind, specVersion}` document envelope. Only
// shape lives here — every semantic rule (single start, acyclicity, ports,
// references) is a compile diagnostic in `packages/agent/src/workflow/`.

const START = {
  id: 'start',
  type: 'start',
  inputs: [{ id: 'path', type: 'string', label: '文件', required: true }],
} as const

describe('WorkflowGraphNodeSchema', () => {
  it('accepts all five node types with common and specific fields', () => {
    const nodes = [
      START,
      {
        id: 'read',
        type: 'tool',
        label: '读取',
        position: { x: 10, y: -3.5 },
        tool: 'read-file',
        params: { path: '{{input.path}}', nested: { deep: [1, 'x', null] } },
        timeoutMs: 5000,
        onFailure: { goto: 'fallback' },
      },
      { id: 'ask', type: 'llm', prompt: 'Summarise {{input.path}}', system: 'Be terse.', temperature: 1 },
      { id: 'cond', type: 'condition', expr: { left: '{{input.path}}', op: 'eq', right: 'a.md' } },
      { id: 'note-1', type: 'note', text: 'remember to check the file' },
    ]
    expect(WorkflowGraphNodeSchema.safeParse(nodes[0]).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse(nodes[1]).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse(nodes[2]).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse(nodes[3]).success).toBe(true)
  })

  it('rejects unknown node types and unknown extra keys', () => {
    expect(WorkflowGraphNodeSchema.safeParse({ id: 'x', type: 'loop' }).success).toBe(false)
    expect(WorkflowGraphNodeSchema.safeParse({ ...START, extra: 1 }).success).toBe(false)
  })

  it('enforces the node id grammar and the 120-character label cap', () => {
    expect(WorkflowGraphNodeSchema.safeParse({ id: 'Bad', type: 'note', text: '' }).success).toBe(false)
    expect(WorkflowGraphNodeSchema.safeParse({ id: '9start', type: 'note', text: '' }).success).toBe(false)
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'a'.repeat(65), type: 'note', text: '' }).success,
    ).toBe(false)
    expect(WorkflowGraphNodeSchema.safeParse({ id: 'a-b_c', type: 'note', text: '' }).success).toBe(false)
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'n1', type: 'note', text: '', label: 'x'.repeat(121) })
        .success,
    ).toBe(false)
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'n1', type: 'note', text: '', label: 'x'.repeat(120) })
        .success,
    ).toBe(true)
  })

  it('accepts the three onFailure strategies and rejects others', () => {
    const base = { id: 't', type: 'tool', tool: 'x', params: {} }
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, onFailure: 'stop' }).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, onFailure: 'continue' }).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, onFailure: { goto: 'other' } }).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, onFailure: 'retry' }).success).toBe(false)
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, onFailure: { goto: 7 } }).success).toBe(false)
  })

  it('caps start.inputs at 32 field definitions', () => {
    const field = { id: 'f', type: 'string', label: '' }
    const many = Array.from({ length: 32 }, (_, i) => ({ ...field, id: `f${i}` }))
    expect(WorkflowGraphNodeSchema.safeParse({ id: 'start', type: 'start', inputs: many }).success).toBe(
      true,
    )
    const tooMany = Array.from({ length: 33 }, (_, i) => ({ ...field, id: `f${i}` }))
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'start', type: 'start', inputs: tooMany }).success,
    ).toBe(false)
  })
})

describe('WorkflowGraphLlmNodeSchema', () => {
  const base = { id: 'ask', type: 'llm', prompt: 'Summarise {{input.path}}' } as const

  it('accepts the minimal node and every optional field (R26)', () => {
    expect(WorkflowGraphLlmNodeSchema.safeParse(base).success).toBe(true)
    expect(
      WorkflowGraphLlmNodeSchema.safeParse({
        ...base,
        label: '总结',
        position: { x: 0, y: 0 },
        system: 'You are concise.',
        temperature: 1.5,
        responseSchema: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } },
        timeoutMs: 5000,
        onFailure: { goto: 'fallback' },
      }).success,
    ).toBe(true)
  })

  it('rejects a missing or non-string prompt and extra keys', () => {
    expect(WorkflowGraphLlmNodeSchema.safeParse({ id: 'ask', type: 'llm' }).success).toBe(false)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, prompt: 3 }).success).toBe(false)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, extra: 1 }).success).toBe(false)
  })

  it('caps temperature at 0–2 and requires responseSchema to be an object', () => {
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, temperature: 0 }).success).toBe(true)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, temperature: 2 }).success).toBe(true)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, temperature: -0.1 }).success).toBe(false)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, temperature: 2.1 }).success).toBe(false)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, responseSchema: [] }).success).toBe(false)
    expect(WorkflowGraphLlmNodeSchema.safeParse({ ...base, responseSchema: 'object' }).success).toBe(false)
  })

  it('is part of the node union and requires a positive timeoutMs', () => {
    expect(WorkflowGraphNodeSchema.safeParse(base).success).toBe(true)
    expect(WorkflowGraphNodeSchema.safeParse({ ...base, timeoutMs: 0 }).success).toBe(false)
  })
})

describe('WorkflowGraphConditionOps', () => {
  it('enumerates the twelve operators (R27) with ours names for the shared ones', () => {
    expect([...WorkflowGraphConditionOps]).toEqual([
      'eq',
      'ne',
      'gt',
      'ge',
      'lt',
      'le',
      'contains',
      'not_contains',
      'starts_with',
      'ends_with',
      'exists',
      'not_exists',
    ])
  })

  it('accepts the new operators on a condition node', () => {
    for (const op of ['not_contains', 'starts_with', 'ends_with'] as const) {
      expect(
        WorkflowGraphNodeSchema.safeParse({ id: 'c', type: 'condition', expr: { left: 'a', op, right: 'b' } })
          .success,
      ).toBe(true)
    }
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'c', type: 'condition', expr: { left: 'a', op: 'not_exists' } })
        .success,
    ).toBe(true)
    // Shape only: a missing `right` is legal here for every op — the
    // requires-right/forbids-right rules are `BAD_EXPR` compile diagnostics.
    expect(
      WorkflowGraphNodeSchema.safeParse({ id: 'c', type: 'condition', expr: { left: 'a', op: 'lt' } }).success,
    ).toBe(true)
  })
})

describe('WorkflowGraphFieldDefSchema', () => {
  it('accepts each of the nine field types', () => {
    const types = [
      'string',
      'text',
      'number',
      'boolean',
      'choice',
      'file',
      'directory',
      'array',
      'object',
    ] as const
    for (const type of types) {
      const field = { id: 'f', type, label: '' }
      expect(WorkflowGraphFieldDefSchema.safeParse(field).success).toBe(true)
    }
  })

  it('rejects an unknown field type and a bad field id grammar', () => {
    expect(WorkflowGraphFieldDefSchema.safeParse({ id: 'f', type: 'enum', label: '' }).success).toBe(
      false,
    )
    expect(
      WorkflowGraphFieldDefSchema.safeParse({ id: 'Upper', type: 'string', label: '' }).success,
    ).toBe(false)
    expect(WorkflowGraphFieldDefSchema.safeParse({ id: 'f', type: 'string' }).success).toBe(false)
  })

  it('accepts choice options and the numeric bounds', () => {
    const field = {
      id: 'level',
      type: 'choice',
      label: '',
      options: [
        { value: 'low', label: '低' },
        { value: 'high', label: '高' },
      ],
    }
    expect(WorkflowGraphFieldDefSchema.safeParse(field).success).toBe(true)
    expect(WorkflowGraphFieldDefSchema.safeParse({ ...field, default: 'low', min: 0, max: 9 }).success).toBe(
      true,
    )
    expect(
      WorkflowGraphFieldDefSchema.safeParse({ ...field, options: [{ value: 'low', label: 1 }] })
        .success,
    ).toBe(false)
  })
})

describe('WorkflowGraphEdgeSchema', () => {
  it('accepts an edge with or without a port name', () => {
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'a', to: 'b' }).success).toBe(true)
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'a', fromPort: 'out', to: 'b' }).success).toBe(true)
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'c', fromPort: 'then', to: 'b' }).success).toBe(
      true,
    )
  })

  it('rejects unknown port names and endpoint ids outside the grammar', () => {
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'a', fromPort: 'error', to: 'b' }).success).toBe(
      false,
    )
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'A', to: 'b' }).success).toBe(false)
    expect(WorkflowGraphEdgeSchema.safeParse({ from: 'a' }).success).toBe(false)
  })
})

describe('WorkflowGraphSchema', () => {
  it('accepts a full graph and rejects wrong top-level shapes', () => {
    const graph = {
      nodes: [START, { id: 'n', type: 'note', text: '' }],
      edges: [{ from: 'start', to: 'n' }],
    }
    expect(WorkflowGraphSchema.safeParse(graph).success).toBe(true)
    expect(WorkflowGraphSchema.safeParse({ nodes: [] }).success).toBe(false)
    expect(WorkflowGraphSchema.safeParse({ nodes: [], edges: [], extra: true }).success).toBe(false)
    expect(WorkflowGraphSchema.safeParse('graph').success).toBe(false)
  })

  it('caps nodes at 500 and edges at 1000 (S-10 R30〔2026-12-29 补 · 安全审查〕)', () => {
    const node = (i: number): { id: string; type: string; text: string } => ({ id: `n${i}`, type: 'note', text: '' })
    const edge = (i: number): { from: string; to: string } => ({ from: 'start', to: `n${i}` })
    const nodes = Array.from({ length: WORKFLOW_GRAPH_MAX_NODES }, (_, i) => node(i))
    expect(WorkflowGraphSchema.safeParse({ nodes, edges: [] }).success).toBe(true)
    expect(WorkflowGraphSchema.safeParse({ nodes: [...nodes, node(-1)], edges: [] }).success).toBe(false)
    const edges = Array.from({ length: WORKFLOW_GRAPH_MAX_EDGES }, (_, i) => edge(i))
    expect(WorkflowGraphSchema.safeParse({ nodes: [START], edges }).success).toBe(true)
    expect(WorkflowGraphSchema.safeParse({ nodes: [START], edges: [...edges, edge(-1)] }).success).toBe(false)
  })
})

describe('WorkflowGraphDocumentSchema', () => {
  const doc = {
    kind: WORKFLOW_GRAPH_KIND,
    specVersion: WORKFLOW_GRAPH_SPEC_VERSION,
    name: '周报',
    graph: { nodes: [START], edges: [] },
  }

  it('accepts the version envelope with an optional exportedAt', () => {
    expect(WorkflowGraphDocumentSchema.safeParse(doc).success).toBe(true)
    expect(
      WorkflowGraphDocumentSchema.safeParse({ ...doc, exportedAt: '2026-12-03T00:00:00.000Z' })
        .success,
    ).toBe(true)
  })

  it('rejects a wrong kind, a wrong specVersion and extra keys', () => {
    expect(WorkflowGraphDocumentSchema.safeParse({ ...doc, kind: 'other-kind' }).success).toBe(false)
    expect(WorkflowGraphDocumentSchema.safeParse({ ...doc, specVersion: 2 }).success).toBe(false)
    expect(WorkflowGraphDocumentSchema.safeParse({ ...doc, specVersion: '1' }).success).toBe(false)
    expect(WorkflowGraphDocumentSchema.safeParse({ ...doc, extra: 1 }).success).toBe(false)
    expect(WorkflowGraphDocumentSchema.safeParse({ ...doc, name: 3 }).success).toBe(false)
  })
})
