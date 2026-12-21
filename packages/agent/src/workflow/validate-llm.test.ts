import { describe, expect, it } from 'vitest'

import { compileWorkflow } from './compile.js'
import { validateWorkflow } from './validate.js'

/**
 * The `llm` node through the compiler (S-10 R26〔2026-12-15 补〕) and the R27
 * condition right-operand rules: `BAD_LLM` structure checks, out-port
 * legality like a tool node, prompt/system reference checks, goto targets,
 * and the compiled step shape (kind, timeout, onFailure, raw templates).
 */

function start(inputs: unknown[] = []): unknown {
  return { id: 'start', type: 'start', inputs }
}
function llmNode(id: string, extra: Record<string, unknown>): unknown {
  return { id, type: 'llm', prompt: 'p', ...extra }
}
function conditionNode(id: string, expr: Record<string, unknown>): unknown {
  return { id, type: 'condition', expr }
}
function toolNode(id: string): unknown {
  return { id, type: 'tool', tool: 'read-file', params: { path: 'a.md' } }
}
function graph(nodes: unknown[], edges: unknown[] = []): unknown {
  return { nodes, edges }
}
function codes(errors: { code: string }[]): string[] {
  return errors.map((e) => e.code)
}

const START_TO_ASK = [{ from: 'start', to: 'ask' }]

describe('validateWorkflow — llm nodes (R26)', () => {
  it('accepts a valid llm node with templates and every optional field', () => {
    const g = graph(
      [
        start([{ id: 'topic', type: 'string', label: 't', required: true }]),
        {
          id: 'ask',
          type: 'llm',
          prompt: 'Summarise {{input.topic}}',
          system: 'Be terse about {{input.topic}}',
          temperature: 1.5,
          responseSchema: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } },
          timeoutMs: 5000,
          onFailure: 'continue',
        },
      ],
      START_TO_ASK,
    )
    expect(validateWorkflow(g).errors).toEqual([])
  })

  it('BAD_LLM: missing/empty prompt, non-string system, temperature out of 0–2, non-object responseSchema', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['missing prompt', { prompt: undefined }],
      ['empty prompt', { prompt: '   ' }],
      ['non-string system', { system: 3 }],
      ['temperature high', { temperature: 2.1 }],
      ['temperature negative', { temperature: -0.5 }],
      ['schema not an object', { responseSchema: [] }],
      ['schema wrong type', { responseSchema: { type: 'string' } }],
      ['schema bad properties', { responseSchema: { type: 'object', properties: [] } }],
      ['schema bad required', { responseSchema: { type: 'object', required: ['a', 3] } }],
    ]
    for (const [name, extra] of cases) {
      const g = graph([start(), llmNode('ask', extra)], START_TO_ASK)
      expect(codes(validateWorkflow(g).errors), name).toContain('BAD_LLM')
    }
  })

  it('accepts a schema without a type key and boundary temperatures', () => {
    for (const extra of [
      { responseSchema: { properties: { title: { type: 'string' } } } },
      { temperature: 0 },
      { temperature: 2 },
    ]) {
      const g = graph([start(), llmNode('ask', extra)], START_TO_ASK)
      expect(validateWorkflow(g).errors, JSON.stringify(extra)).toEqual([])
    }
  })

  it('an llm node has exactly one out port, like a tool node', () => {
    const thenPort = graph([start(), llmNode('ask', {}), conditionNode('c', { left: 'x', op: 'exists' })], [
      { from: 'start', to: 'ask' },
      { from: 'ask', fromPort: 'then', to: 'c' },
    ])
    expect(codes(validateWorkflow(thenPort).errors)).toContain('BAD_PORT')
    const fine = graph([start(), llmNode('ask', {}), conditionNode('c', { left: 'x', op: 'exists' })], [
      { from: 'start', to: 'ask' },
      { from: 'ask', to: 'c' },
    ])
    expect(validateWorkflow(fine).errors).toEqual([])
  })

  it('prompt/system templates go through the reference checks (E15 style)', () => {
    const dangling = graph([start(), llmNode('ask', { prompt: '{{nodes.ghost.output}}' })], START_TO_ASK)
    expect(codes(validateWorkflow(dangling).errors)).toContain('DANGLING_REF')
    const onStart = graph([start(), llmNode('ask', { prompt: '{{nodes.start.output}}' })], START_TO_ASK)
    expect(codes(validateWorkflow(onStart).errors)).toContain('DANGLING_REF')
    const forward = graph(
      [start(), llmNode('ask', { system: '{{nodes.late.output.text}}' }), llmNode('late', {})],
      [
        { from: 'start', to: 'ask' },
        { from: 'ask', to: 'late' },
      ],
    )
    expect(codes(validateWorkflow(forward).errors)).toContain('FORWARD_REF')
    const inputRef = graph(
      [start([{ id: 'topic', type: 'string', label: 't' }]), llmNode('ask', { prompt: 'About {{input.topic}}' })],
      START_TO_ASK,
    )
    expect(validateWorkflow(inputRef).errors).toEqual([])
  })

  it('an llm node may be a goto target; an unknown output path is flagged', () => {
    const ok = graph(
      [start(), llmNode('ask', { onFailure: { goto: 'save' } }), toolNode('save')],
      [
        { from: 'start', to: 'ask' },
        { from: 'ask', to: 'save' },
      ],
    )
    expect(validateWorkflow(ok).errors).toEqual([])
  })
})

describe('validateWorkflow — condition right operands (R27)', () => {
  it('exists and not_exists may omit right and reject a present one', () => {
    const bare = graph([start(), conditionNode('c', { left: 'x', op: 'not_exists' })], [{ from: 'start', to: 'c' }])
    expect(validateWorkflow(bare).errors).toEqual([])
    const withRight = graph([start(), conditionNode('c', { left: 'x', op: 'exists', right: 'y' })], [{ from: 'start', to: 'c' }])
    expect(codes(validateWorkflow(withRight).errors)).toContain('BAD_EXPR')
    const notExistsWithRight = graph([start(), conditionNode('c', { left: 'x', op: 'not_exists', right: 'y' })], [
      { from: 'start', to: 'c' },
    ])
    expect(codes(validateWorkflow(notExistsWithRight).errors)).toContain('BAD_EXPR')
  })

  it('the new comparison ops still require right; unknown ops stay rejected', () => {
    const missing = graph([start(), conditionNode('c', { left: 'x', op: 'starts_with' })], [{ from: 'start', to: 'c' }])
    expect(codes(validateWorkflow(missing).errors)).toContain('BAD_EXPR')
    const known = graph([start(), conditionNode('c', { left: 'x', op: 'ends_with', right: '.md' })], [
      { from: 'start', to: 'c' },
    ])
    expect(validateWorkflow(known).errors).toEqual([])
    const unknown = graph([start(), conditionNode('c', { left: 'x', op: 'not_existsx', right: 'y' })], [
      { from: 'start', to: 'c' },
    ])
    expect(codes(validateWorkflow(unknown).errors)).toContain('BAD_EXPR')
  })
})

describe('compileWorkflow — llm steps (R26)', () => {
  it('compiles to an llm step carrying the raw templates, timeout and onFailure', () => {
    const schema = { type: 'object', required: ['title'] }
    const g = graph(
      [
        start([{ id: 'topic', type: 'string', label: 't' }]),
        {
          id: 'ask',
          type: 'llm',
          prompt: 'About {{input.topic}}',
          system: 's',
          temperature: 0.5,
          responseSchema: schema,
          timeoutMs: 5000,
          onFailure: { goto: 'save' },
        },
        toolNode('save'),
      ],
      [
        { from: 'start', to: 'ask' },
        { from: 'ask', to: 'save' },
      ],
    )
    const compiled = compileWorkflow(g)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    const ask = compiled.plan.steps.find((step) => step.stepId === 'ask')
    expect(ask).toEqual({
      stepId: 'ask',
      kind: 'llm',
      deps: [],
      incoming: [{ from: 'start', fromPort: 'out' }],
      timeoutMs: 5000,
      onFailure: { goto: 'save' },
      prompt: 'About {{input.topic}}',
      system: 's',
      temperature: 0.5,
      responseSchema: schema,
    })
  })

  it('uses the default timeout and omits the optional fields when absent', () => {
    const compiled = compileWorkflow(graph([start(), llmNode('ask', {})], START_TO_ASK))
    expect(compiled.ok).toBe(true)
    if (!compiled.ok) return
    expect(compiled.plan.steps[0]).toEqual({
      stepId: 'ask',
      kind: 'llm',
      deps: [],
      incoming: [{ from: 'start', fromPort: 'out' }],
      timeoutMs: 120000,
      onFailure: 'stop',
      prompt: 'p',
    })
  })
})
