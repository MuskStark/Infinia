import { describe, expect, it } from 'vitest'

import type { ToolSchemaInfo } from './model.js'
import { validateRunInput } from './model.js'
import { validateWorkflow } from './validate.js'
import { WORKFLOW_GRAPH_MAX_NODES, type WorkflowGraphFieldDef } from '@infinia/v2-protocol'

// S-10 §编译 (diagnostic catalogue) + R1–R7 + E14/E15. One case per code at
// the minimum; E14 and E15 assert the spec's expected `errors[0].code` order.

const READ_FILE: ToolSchemaInfo = {
  name: 'read-file',
  parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
}
const WRITE_FILE: ToolSchemaInfo = {
  name: 'write-file',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' }, content: { type: 'string' } },
    required: ['path', 'content'],
  },
}
const RUN_COMMAND: ToolSchemaInfo = {
  name: 'run-command',
  parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
}
const RENDER_NOTE: ToolSchemaInfo = {
  name: 'render-note',
  parameters: { type: 'object', properties: { x: { type: 'string' } }, required: [] },
}
const SET_LIMIT: ToolSchemaInfo = {
  name: 'set-limit',
  parameters: { type: 'object', properties: { count: { type: 'number' } }, required: ['count'] },
}
const CATALOG = [READ_FILE, WRITE_FILE, RUN_COMMAND, RENDER_NOTE, SET_LIMIT]

function start(inputs: unknown[] = []): unknown {
  return { id: 'start', type: 'start', inputs }
}
function toolNode(
  id: string,
  toolName: string,
  params: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): unknown {
  return { id, type: 'tool', tool: toolName, params, ...extra }
}
function conditionNode(id: string, expr: Record<string, unknown>): unknown {
  return { id, type: 'condition', expr }
}
function noteNode(id: string): unknown {
  return { id, type: 'note', text: 'sticky' }
}
function graph(nodes: unknown[], edges: unknown[] = []): unknown {
  return { nodes, edges }
}
function codes(errors: { code: string }[]): string[] {
  return errors.map((e) => e.code)
}

describe('validateWorkflow — structure (R1–R3)', () => {
  it('accepts the E1 graph with no diagnostics', () => {
    const g = graph(
      [
        start([{ id: 'path', type: 'string', label: '文件', required: true }]),
        toolNode('read', 'read-file', { path: '{{input.path}}' }),
        toolNode('save', 'write-file', { path: 'copy.md', content: '{{nodes.read.output.content}}' }),
      ],
      [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'save' },
      ],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })

  it('NO_START: empty nodes, missing fields and unreadable shapes all report NO_START (R1)', () => {
    for (const g of [
      graph([]),
      graph([], []),
      {},
      null,
      'graph',
      { nodes: [], edges: [] },
      { nodes: 'x', edges: [] },
      { nodes: [], edges: 4 },
    ]) {
      const result = validateWorkflow(g, CATALOG)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]?.code).toBe('NO_START')
    }
  })

  it('MULTI_START: more than one start node is rejected', () => {
    const twoStarts = [
      start(),
      { id: 'start-2', type: 'start', inputs: [] },
      toolNode('t', 'render-note', { x: 'p' }),
    ]
    const result = validateWorkflow(graph(twoStarts, [{ from: 'start', to: 't' }]), CATALOG)
    expect(result.errors[0]?.code).toBe('MULTI_START')
  })

  it('DUPLICATE_ID: duplicate ids, illegal ids and unreadable node entries', () => {
    const dup = validateWorkflow(
      graph([start(), toolNode('a', 'read-file', { path: 'p' }), toolNode('a', 'read-file', { path: 'q' })], [{ from: 'start', to: 'a' }]),
      CATALOG,
    )
    expect(dup.errors).toEqual([expect.objectContaining({ code: 'DUPLICATE_ID', node: 'a' })])
    const illegal = validateWorkflow(graph([start(), { id: 'Bad', type: 'note', text: '' }]), CATALOG)
    expect(codes(illegal.errors)).toContain('DUPLICATE_ID')
    const unreadable = validateWorkflow(graph([start(), 42]), CATALOG)
    expect(codes(unreadable.errors)).toContain('DUPLICATE_ID')
  })

  it('UNKNOWN_NODE: endpoints must exist, unreadable edges included', () => {
    const ghost = validateWorkflow(graph([start(), toolNode('t', 'render-note', { x: 'p' })], [{ from: 'start', to: 'ghost' }]), CATALOG)
    expect(codes(ghost.errors)).toEqual(['UNKNOWN_NODE', 'UNREACHABLE_NODE'])
    expect(ghost.errors[0]?.edge).toBe(0)
    const junk = validateWorkflow(graph([start()], [42]), CATALOG)
    expect(codes(junk.errors)).toContain('UNKNOWN_NODE')
  })

  it('EDGE_ON_NOTE: notes may not be edge endpoints', () => {
    const asTarget = validateWorkflow(graph([start(), noteNode('n')], [{ from: 'start', to: 'n' }]), CATALOG)
    expect(asTarget.errors).toEqual([expect.objectContaining({ code: 'EDGE_ON_NOTE', edge: 0 })])
    const asSource = validateWorkflow(
      graph([start(), noteNode('n'), toolNode('t', 'render-note', { x: 'p' })], [
        { from: 'start', to: 't' },
        { from: 'n', to: 't' },
      ]),
      CATALOG,
    )
    expect(codes(asSource.errors)).toContain('EDGE_ON_NOTE')
  })

  it('BAD_PORT: port names must match the source node type', () => {
    const wrongOnTool = validateWorkflow(
      graph([start(), toolNode('t', 'render-note', { x: 'p' })], [{ from: 'start', fromPort: 'then', to: 't' }]),
      CATALOG,
    )
    expect(codes(wrongOnTool.errors)).toEqual(['BAD_PORT', 'UNREACHABLE_NODE'])
    expect(wrongOnTool.errors[0]?.edge).toBe(0)
    const missingOnCondition = validateWorkflow(
      graph([start(), conditionNode('c', { left: 'x', op: 'exists' }), toolNode('t', 'render-note', { x: 'p' })], [
        { from: 'start', to: 'c' },
        { from: 'c', to: 't' },
      ]),
      CATALOG,
    )
    expect(codes(missingOnCondition.errors)).toEqual(['BAD_PORT', 'UNREACHABLE_NODE'])
    expect(missingOnCondition.errors[0]?.edge).toBe(1)
    const outOnCondition = validateWorkflow(
      graph([start(), conditionNode('c', { left: 'x', op: 'exists' })], [{ from: 'c', fromPort: 'out', to: 'start' }]),
      CATALOG,
    )
    expect(codes(outOnCondition.errors)).toContain('BAD_PORT')
  })

  it('CYCLE: E14 graph A reports CYCLE first (a→b→a)', () => {
    const g = graph(
      [start(), toolNode('a', 'read-file', { path: 'x' }), toolNode('b', 'read-file', { path: 'y' })],
      [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    )
    const result = validateWorkflow(g, CATALOG)
    expect(result.errors[0]?.code).toBe('CYCLE')
    expect(codes(result.errors)).not.toContain('UNKNOWN_TOOL')
  })

  it('GRAPH_TOO_LARGE: an oversized stored graph short-circuits the analysis (R30〔2026-12-29 补 · 安全审查〕)', () => {
    // 501 nodes: one start plus 500 read-file steps (unreachable nodes are
    // moot — the size gate returns before the walk).
    const nodes = [start(), ...Array.from({ length: 500 }, (_, i) => toolNode(`n${i}`, 'read-file', { path: 'x' }))]
    const oversized = graph(nodes, [])
    const result = validateWorkflow(oversized, CATALOG)
    expect(codes(result.errors)).toEqual(['GRAPH_TOO_LARGE'])
    // 1001 edges over a small graph trip the same gate.
    const edges = Array.from({ length: 1001 }, () => ({ from: 'start', to: 'start' }))
    const wide = validateWorkflow(graph([start(), toolNode('a', 'read-file', { path: 'x' })], edges), CATALOG)
    expect(codes(wide.errors)).toEqual(['GRAPH_TOO_LARGE'])
    // A graph at the caps is analyzed normally (its real diagnostics surface).
    const atCap = graph(
      [
        start(),
        ...Array.from({ length: WORKFLOW_GRAPH_MAX_NODES - 1 }, (_, i) => toolNode(`n${i}`, 'read-file', { path: 'x' })),
      ],
      [{ from: 'start', to: 'n0' }],
    )
    expect(codes(validateWorkflow(atCap, CATALOG).errors)).not.toContain('GRAPH_TOO_LARGE')
  })
})

describe('validateWorkflow — tool nodes (R4, R17)', () => {
  it('UNKNOWN_TOOL: E14 graph B (tool not in the catalog)', () => {
    const g = graph([start(), toolNode('t', 'no-such-tool', {})], [{ from: 'start', to: 't' }])
    const result = validateWorkflow(g, CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'UNKNOWN_TOOL', tool: 'no-such-tool' })])
  })

  it('UNKNOWN_PARAM: every params key must be declared by the tool schema', () => {
    const g = graph([start(), toolNode('t', 'read-file', { path: 'p', nope: 1 })], [{ from: 'start', to: 't' }])
    const result = validateWorkflow(g, CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'UNKNOWN_PARAM', param: 'nope', tool: 'read-file' })])
  })

  it('MISSING_PARAM: schema-required properties must appear in params', () => {
    const g = graph([start(), toolNode('t', 'read-file', {})], [{ from: 'start', to: 't' }])
    const result = validateWorkflow(g, CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'MISSING_PARAM', param: 'path', tool: 'read-file' })])
  })

  it('WORKFLOW_TOOL: the workflow tool may not be a node tool', () => {
    const g = graph([start(), toolNode('t', 'workflow', {})], [{ from: 'start', to: 't' }])
    expect(validateWorkflow(g, CATALOG).errors).toEqual([
      expect.objectContaining({ code: 'WORKFLOW_TOOL', node: 't' }),
    ])
  })

  it('tool checks are skipped entirely when no catalog is provided', () => {
    const g = graph([start(), toolNode('t', 'anything-at-all', { whatever: 1 })], [{ from: 'start', to: 't' }])
    expect(validateWorkflow(g).errors).toEqual([])
  })
})

describe('validateWorkflow — start field definitions (R2, BAD_FIELD)', () => {
  it('accepts a fully specified start with bounds and choice defaults', () => {
    const g = graph([
      start([
        { id: 'path', type: 'string', label: '', required: true },
        { id: 'level', type: 'choice', label: '', options: [{ value: 'low', label: '' }], default: 'low' },
        { id: 'limit', type: 'number', label: '', min: 0, max: 10, default: 5 },
        { id: 'flag', type: 'boolean', label: '', default: false },
        { id: 'tags', type: 'array', label: '', default: [] },
        { id: 'config', type: 'object', label: '', default: {} },
      ]),
    ])
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })

  it('rejects malformed field definitions', () => {
    const cases: unknown[][] = [
      ['inputs is not an array', 'x'],
      ['duplicate field ids', [{ id: 'a', type: 'string', label: '' }, { id: 'a', type: 'string', label: '' }]],
      ['bad field id grammar', [{ id: 'Path', type: 'string', label: '' }]],
      ['missing label', [{ id: 'p', type: 'string' }]],
      ['unknown field type', [{ id: 'p', type: 'enum', label: '' }]],
      ['choice without options', [{ id: 'p', type: 'choice', label: '' }]],
      ['choice with empty options', [{ id: 'p', type: 'choice', label: '', options: [] }]],
      ['choice default outside options', [{ id: 'p', type: 'choice', label: '', options: [{ value: 'a', label: '' }], default: 'b' }]],
      ['default type mismatch', [{ id: 'p', type: 'number', label: '', default: 'x' }]],
      ['default out of bounds', [{ id: 'p', type: 'number', label: '', max: 10, default: 12 }]],
      ['non-numeric bound', [{ id: 'p', type: 'number', label: '', min: '0' }]],
    ]
    for (const [, inputs] of cases) {
      const result = validateWorkflow(graph([start(inputs as unknown[])]), CATALOG)
      expect(codes(result.errors)).toContain('BAD_FIELD')
    }
  })

  it('rejects more than 32 field definitions', () => {
    const many = Array.from({ length: 33 }, (_, i) => ({ id: `f${i}`, type: 'string', label: '' }))
    expect(codes(validateWorkflow(graph([start(many)]), CATALOG).errors)).toContain('BAD_FIELD')
  })
})

describe('validateWorkflow — templates (R5, R6, E15)', () => {
  const base = (paramX: unknown): unknown[] => [
    start(),
    toolNode('t', 'render-note', { x: paramX }),
    toolNode('other', 'render-note', { x: 'p' }),
  ]
  const baseEdges = [
    { from: 'start', to: 't' },
    { from: 'start', to: 'other' },
  ]

  it('E15 case 1: {{}} is TEMPLATE_SYNTAX', () => {
    const result = validateWorkflow(graph(base('{{}}'), baseEdges), CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'TEMPLATE_SYNTAX', node: 't', param: 'x' })])
  })

  it('E15 case 2: an unclosed opener is TEMPLATE_SYNTAX', () => {
    const result = validateWorkflow(graph(base('{{input.q'), baseEdges), CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'TEMPLATE_SYNTAX' })])
  })

  it('E15 case 3: referencing a sibling (non-predecessor) node is FORWARD_REF', () => {
    const result = validateWorkflow(graph(base('{{nodes.other.output}}'), baseEdges), CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'FORWARD_REF', node: 't' })])
  })

  it('E15 case 4: referencing start via nodes. is DANGLING_REF', () => {
    const result = validateWorkflow(graph(base('{{nodes.start.output}}'), baseEdges), CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'DANGLING_REF', node: 't' })])
  })

  it('E14 graph D: {{nodes.ghost.output}} is DANGLING_REF', () => {
    const g = graph(
      [start(), toolNode('t', 'read-file', { path: '{{nodes.ghost.output}}' })],
      [{ from: 'start', to: 't' }],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([
      expect.objectContaining({ code: 'DANGLING_REF' }),
    ])
  })

  it('UNKNOWN_INPUT_FIELD: input references must name a defined start field', () => {
    const g = graph(
      [start([{ id: 'path', type: 'string', label: '' }]), toolNode('t', 'read-file', { path: '{{input.nosuch}}' })],
      [{ from: 'start', to: 't' }],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([
      expect.objectContaining({ code: 'UNKNOWN_INPUT_FIELD', param: 'path' }),
    ])
  })

  it('TYPE_MISMATCH: whole-string input refs must match the declared param type (compat table)', () => {
    const g = graph(
      [
        start([{ id: 'limit', type: 'number', label: '上限', required: true }]),
        toolNode('t', 'read-file', { path: '{{input.limit}}' }),
      ],
      [{ from: 'start', to: 't' }],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([
      expect.objectContaining({ code: 'TYPE_MISMATCH', param: 'path' }),
    ])
  })

  it('E4: a number field into a number param raises nothing (whole-string compat)', () => {
    const g = graph(
      [
        start([{ id: 'limit', type: 'number', label: '上限', required: true }]),
        toolNode('t', 'set-limit', { count: '{{input.limit}}' }),
      ],
      [{ from: 'start', to: 't' }],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })

  it('references through goto recovery edges count as predecessors', () => {
    const g = graph(
      [
        start(),
        toolNode('bad', 'run-command', { command: 'exit 3' }, { onFailure: { goto: 'fallback' } }),
        toolNode('fallback', 'render-note', { x: '{{nodes.bad.output}}' }),
      ],
      [{ from: 'start', to: 'bad' }],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })
})

describe('validateWorkflow — conditions and failure targets', () => {
  it('BAD_EXPR: a non-exists op requires right; the op must be known; expr must be readable', () => {
    const mk = (expr: unknown): unknown =>
      graph([start(), conditionNode('c', expr as Record<string, unknown>)], [{ from: 'start', to: 'c' }])
    for (const [name, expr] of [
      ['missing right', { left: 'x', op: 'gt' }],
      ['unknown op', { left: 'x', op: 'between', right: 'y' }],
      ['non-string right', { left: 'x', op: 'eq', right: 5 }],
      ['missing left', { op: 'exists' }],
      ['expr not an object', 'x > 5'],
    ] as const) {
      expect(codes(validateWorkflow(mk(expr), CATALOG).errors), name).toContain('BAD_EXPR')
    }
    const ok = mk({ left: 'x', op: 'exists' })
    expect(validateWorkflow(ok, CATALOG).errors).toEqual([])
  })

  it('BAD_ONFAILURE: goto target must exist, be executable, and not close a cycle', () => {
    const ghost = graph(
      [start(), toolNode('t', 'run-command', { command: 'x' }, { onFailure: { goto: 'ghost' } })],
      [{ from: 'start', to: 't' }],
    )
    expect(validateWorkflow(ghost, CATALOG).errors).toEqual([expect.objectContaining({ code: 'BAD_ONFAILURE' })])
    const toStart = graph(
      [start(), toolNode('t', 'run-command', { command: 'x' }, { onFailure: { goto: 'start' } })],
      [{ from: 'start', to: 't' }],
    )
    expect(codes(validateWorkflow(toStart, CATALOG).errors)).toContain('BAD_ONFAILURE')
    const badShape = graph(
      [start(), toolNode('t', 'run-command', { command: 'x' }, { onFailure: 'retry' })],
      [{ from: 'start', to: 't' }],
    )
    expect(codes(validateWorkflow(badShape, CATALOG).errors)).toContain('BAD_ONFAILURE')
    const cycle = graph(
      [
        start(),
        toolNode('a', 'run-command', { command: 'x' }),
        toolNode('b', 'run-command', { command: 'y' }, { onFailure: { goto: 'a' } }),
      ],
      [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'b' },
      ],
    )
    const result = validateWorkflow(cycle, CATALOG)
    expect(result.errors).toEqual([expect.objectContaining({ code: 'BAD_ONFAILURE', node: 'b' })])
  })

  it('accepts every legal onFailure strategy (E10 shape)', () => {
    const g = graph(
      [
        start(),
        toolNode('bad', 'run-command', { command: 'exit 3' }, { onFailure: { goto: 'fallback' } }),
        toolNode('alt', 'run-command', { command: 'y' }, { onFailure: 'continue' }),
        toolNode('fallback', 'write-file', { path: 'fallback.txt', content: 'r' }),
      ],
      [
        { from: 'start', to: 'bad' },
        { from: 'start', to: 'alt' },
      ],
    )
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })
})

describe('validateWorkflow — reachability (R7, E14 graph C)', () => {
  it('UNREACHABLE_NODE: every non-note node must be reachable from start', () => {
    const g = graph([start(), toolNode('lonely', 'read-file', { path: 'a.md' })])
    expect(validateWorkflow(g, CATALOG).errors).toEqual([
      expect.objectContaining({ code: 'UNREACHABLE_NODE', node: 'lonely' }),
    ])
  })

  it('notes are exempt from the reachability rule', () => {
    const g = graph([start(), toolNode('t', 'render-note', { x: 'p' }), noteNode('n')], [{ from: 'start', to: 't' }])
    expect(validateWorkflow(g, CATALOG).errors).toEqual([])
  })
})

describe('validateRunInput (INPUT_REQUIRED / INPUT_TYPE)', () => {
  const FIELDS: WorkflowGraphFieldDef[] = [
    { id: 'path', type: 'string', label: '', required: true },
    { id: 'limit', type: 'number', label: '' },
    { id: 'mode', type: 'choice', label: '', options: [{ value: 'fast', label: '' }] },
  ]

  it('E18: a missing required field reports INPUT_REQUIRED on node start', () => {
    const errors = validateRunInput(FIELDS, {})
    expect(errors).toEqual([expect.objectContaining({ code: 'INPUT_REQUIRED', node: 'start', param: 'path' })])
  })

  it('a wrong value type reports INPUT_TYPE on the field', () => {
    const errors = validateRunInput(FIELDS, { path: 'a.md', limit: '5', mode: 'fast' })
    expect(errors).toEqual([expect.objectContaining({ code: 'INPUT_TYPE', node: 'start', param: 'limit' })])
  })

  it('a choice value outside options reports INPUT_TYPE; a conforming input passes', () => {
    const bad = validateRunInput(FIELDS, { path: 'a', mode: 'slow' })
    expect(bad).toEqual([expect.objectContaining({ code: 'INPUT_TYPE', param: 'mode' })])
    expect(validateRunInput(FIELDS, { path: 'a', limit: 3, mode: 'fast' })).toEqual([])
    expect(validateRunInput(FIELDS, { path: 'a' })).toEqual([])
  })
})
