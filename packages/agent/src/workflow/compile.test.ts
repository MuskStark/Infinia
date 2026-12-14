import { describe, expect, it } from 'vitest'

import type { ToolSchemaInfo } from './model.js'
import { DEFAULT_STEP_TIMEOUT_MS } from './model.js'
import { compileWorkflow } from './compile.js'

// S-10 §编译: the deterministic step plan (R8) — topological order with
// nodes-array tie-breaks, raw param templates, condition branch targets,
// join (wait-for-all-active-sources) inputs, goto error edges and failure
// strategies. Execution semantics belong to the next card.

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
const CATALOG = [READ_FILE, WRITE_FILE, RUN_COMMAND]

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

describe('compileWorkflow — E1 two-step result passing', () => {
  const g = {
    nodes: [
      start([{ id: 'path', type: 'string', label: '文件', required: true }]),
      toolNode('read', 'read-file', { path: '{{input.path}}' }),
      toolNode('save', 'write-file', { path: 'copy.md', content: '{{nodes.read.output.content}}' }),
    ],
    edges: [
      { from: 'start', to: 'read' },
      { from: 'read', to: 'save' },
    ],
  }

  it('produces the two steps in dependency order with join inputs', () => {
    const result = compileWorkflow(g, CATALOG)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.steps.map((s) => s.stepId)).toEqual(['read', 'save'])
    const read = result.plan.steps[0]
    expect(read).toMatchObject({
      stepId: 'read',
      kind: 'tool',
      tool: 'read-file',
      deps: [],
      timeoutMs: DEFAULT_STEP_TIMEOUT_MS,
      onFailure: 'stop',
      params: { path: '{{input.path}}' },
    })
    expect(read?.incoming).toEqual([{ from: 'start', fromPort: 'out' }])
    const save = result.plan.steps[1]
    expect(save?.deps).toEqual(['read'])
    expect(save?.incoming).toEqual([{ from: 'read', fromPort: 'out' }])
    expect(save?.params).toEqual({ path: 'copy.md', content: '{{nodes.read.output.content}}' })
  })

  it('is byte-identical across runs (R8)', () => {
    const a = compileWorkflow(g, CATALOG)
    const b = compileWorkflow(g, CATALOG)
    expect(a.ok && b.ok).toBe(true)
    if (a.ok && b.ok) expect(JSON.stringify(a.plan)).toBe(JSON.stringify(b.plan))
  })
})

describe('compileWorkflow — E7 concurrent branches and the join', () => {
  const g = {
    nodes: [
      start(),
      toolNode('a', 'read-file', { path: 'a.txt' }),
      toolNode('b', 'read-file', { path: 'b.txt' }),
      toolNode('join', 'write-file', { path: 'j.md', content: 'x' }),
    ],
    edges: [
      { from: 'start', to: 'a' },
      { from: 'start', to: 'b' },
      { from: 'a', to: 'join' },
      { from: 'b', to: 'join' },
    ],
  }

  it('records both active sources on the join step', () => {
    const result = compileWorkflow(g, CATALOG)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.steps.map((s) => s.stepId)).toEqual(['a', 'b', 'join'])
    const join = result.plan.steps[2]
    expect(join?.deps).toEqual(['a', 'b'])
    expect(join?.incoming).toEqual([
      { from: 'a', fromPort: 'out' },
      { from: 'b', fromPort: 'out' },
    ])
  })
})

describe('compileWorkflow — condition branch targets (E5 shape)', () => {
  const g = {
    nodes: [
      start(),
      toolNode('read', 'read-file', { path: 'n.txt' }),
      {
        id: 'cond',
        type: 'condition',
        expr: { left: '{{nodes.read.output.content}}', op: 'gt', right: '5' },
      },
      toolNode('big', 'write-file', { path: 'big.txt', content: 'b' }),
      toolNode('small', 'write-file', { path: 'small.txt', content: 's' }),
    ],
    edges: [
      { from: 'start', to: 'read' },
      { from: 'read', to: 'cond' },
      { from: 'cond', fromPort: 'then', to: 'big' },
      { from: 'cond', fromPort: 'else', to: 'small' },
    ],
  }

  it('carries the expression and the per-port targets on the condition step', () => {
    const result = compileWorkflow(g, CATALOG)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.plan.steps.map((s) => s.stepId)).toEqual(['read', 'cond', 'big', 'small'])
    const cond = result.plan.steps[1]
    expect(cond?.kind).toBe('condition')
    expect(cond?.expr).toEqual({ left: '{{nodes.read.output.content}}', op: 'gt', right: '5' })
    expect(cond?.thenTargets).toEqual(['big'])
    expect(cond?.elseTargets).toEqual(['small'])
    expect(cond?.tool).toBeUndefined()
    expect(result.plan.steps[2]?.incoming).toEqual([{ from: 'cond', fromPort: 'then' }])
    expect(result.plan.steps[3]?.incoming).toEqual([{ from: 'cond', fromPort: 'else' }])
  })
})

describe('compileWorkflow — goto error edges and failure strategies (E10 shape)', () => {
  const g = {
    nodes: [
      start(),
      toolNode('bad', 'run-command', { command: 'exit 3' }, { onFailure: { goto: 'fallback' } }),
      toolNode('alt', 'run-command', { command: 'ok' }, { onFailure: 'continue', timeoutMs: 1000 }),
      toolNode('fallback', 'write-file', { path: 'fallback.txt', content: 'r' }),
    ],
    edges: [
      { from: 'start', to: 'bad' },
      { from: 'start', to: 'alt' },
    ],
  }

  it('activates an error edge into the goto target and normalizes strategies', () => {
    const result = compileWorkflow(g, CATALOG)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const byId = new Map(result.plan.steps.map((s) => [s.stepId, s]))
    const bad = byId.get('bad')
    expect(bad?.onFailure).toEqual({ goto: 'fallback' })
    const fallback = byId.get('fallback')
    expect(fallback?.deps).toEqual(['bad'])
    expect(fallback?.incoming).toEqual([{ from: 'bad', fromPort: 'error' }])
    expect(byId.get('alt')?.onFailure).toBe('continue')
    expect(byId.get('alt')?.timeoutMs).toBe(1000)
  })

  it('drops note nodes from the plan', () => {
    const withNote = {
      nodes: [...g.nodes, { id: 'n', type: 'note', text: 'sticky' }],
      edges: [...g.edges],
    }
    const result = compileWorkflow(withNote, CATALOG)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.plan.steps.map((s) => s.stepId)).toEqual(['bad', 'alt', 'fallback'])
    }
  })
})

describe('compileWorkflow — invalid graphs', () => {
  it('E14: the four broken graphs refuse to compile with the spec codes first', () => {
    const cycle = compileWorkflow(
      {
        nodes: [start(), toolNode('a', 'read-file', { path: 'x' }), toolNode('b', 'read-file', { path: 'y' })],
        edges: [
          { from: 'start', to: 'a' },
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      },
      CATALOG,
    )
    expect(cycle.ok).toBe(false)
    if (!cycle.ok) expect(cycle.errors[0]?.code).toBe('CYCLE')

    const unknownTool = compileWorkflow(
      { nodes: [start(), toolNode('t', 'no-such-tool', {})], edges: [{ from: 'start', to: 't' }] },
      CATALOG,
    )
    if (!unknownTool.ok) expect(unknownTool.errors[0]?.code).toBe('UNKNOWN_TOOL')

    const unreachable = compileWorkflow(
      { nodes: [start(), toolNode('lonely', 'read-file', { path: 'a.md' })], edges: [] },
      CATALOG,
    )
    if (!unreachable.ok) expect(unreachable.errors[0]?.code).toBe('UNREACHABLE_NODE')

    const dangling = compileWorkflow(
      {
        nodes: [start(), toolNode('t', 'read-file', { path: '{{nodes.ghost.output}}' })],
        edges: [{ from: 'start', to: 't' }],
      },
      CATALOG,
    )
    if (!dangling.ok) expect(dangling.errors[0]?.code).toBe('DANGLING_REF')
  })
})

// R2.8c regression: `z.toJSONSchema` lists defaulted keys in `required`
// (read-file's offsetLine/lineCount), but a defaulted property never needs to
// be in `params` — the shipped templates rely on this (S-10 R4).
describe('compileWorkflow — defaulted schema properties are not MISSING_PARAM', () => {
  const READ_FILE_DEFAULTS: ToolSchemaInfo = {
    name: 'read-file',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        offsetLine: { type: 'integer', default: 1 },
        lineCount: { type: 'integer', default: 2000 },
      },
      required: ['path', 'offsetLine', 'lineCount'],
    },
  }

  it('compiles when only the truly-required keys are present', () => {
    const result = compileWorkflow(
      {
        nodes: [start(), toolNode('read', 'read-file', { path: 'a.md' })],
        edges: [{ from: 'start', to: 'read' }],
      },
      [READ_FILE_DEFAULTS],
    )
    expect(result.ok).toBe(true)
    if (!result.ok) expect(result.errors[0]?.code).toBe('compile failed')
  })

  it('still reports MISSING_PARAM for a required key without a default', () => {
    const result = compileWorkflow(
      { nodes: [start(), toolNode('read', 'read-file', { offsetLine: 1 })], edges: [{ from: 'start', to: 'read' }] },
      [READ_FILE_DEFAULTS],
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]?.code).toBe('MISSING_PARAM')
  })
})
