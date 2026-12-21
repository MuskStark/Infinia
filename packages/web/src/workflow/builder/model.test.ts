import { describe, expect, it } from 'vitest'

import type { WorkflowGraph, WorkflowGraphStartNode } from '@infinia/v2-protocol'

import type { EditorDocumentData } from '../canvas/document.js'
import {
  categoryOf,
  defaultPortOf,
  inputSourceOf,
  markCompatibility,
  missingRequiredCount,
  nextPosition,
  paletteItems,
  referencesIn,
  requiredParams,
  typesCompatible,
} from './model.js'

function doc(nodes: WorkflowGraph['nodes'], edges: WorkflowGraph['edges'] = []): EditorDocumentData {
  return { name: 'w', graph: { nodes, edges } }
}

const START: WorkflowGraphStartNode = { id: 'start', type: 'start', inputs: [] }

describe('inputSourceOf', () => {
  it('an exact reference is a reference; embedded ones make an expression; the rest is manual', () => {
    expect(inputSourceOf('{{nodes.a.output.text}}')).toEqual({ mode: 'reference', reference: '{{nodes.a.output.text}}' })
    expect(inputSourceOf('Report for {{ input.topic }}')).toEqual({ mode: 'expression' })
    expect(inputSourceOf('plain')).toEqual({ mode: 'manual' })
    expect(inputSourceOf(12)).toEqual({ mode: 'manual' })
    expect(inputSourceOf(undefined)).toEqual({ mode: 'manual' })
  })
})

describe('referencesIn', () => {
  it('lists every reference body, trimmed', () => {
    expect(referencesIn('{{ input.a }} and {{nodes.b.output.x}}')).toEqual(['input.a', 'nodes.b.output.x'])
    expect(referencesIn('none')).toEqual([])
  })
})

describe('defaultPortOf', () => {
  it('a condition offers its first free branch; other nodes their single out port', () => {
    const graph = doc(
      [
        START,
        { id: 'c', type: 'condition', expr: { left: '1', op: 'eq', right: '1' } },
        { id: 't', type: 'tool', tool: 'read-file', params: {} },
      ],
      [{ from: 'c', fromPort: 'then', to: 't' }],
    )
    expect(defaultPortOf('c', graph)).toBe('else')
    expect(defaultPortOf('t', graph)).toBeUndefined()
    expect(defaultPortOf('ghost', graph)).toBeUndefined()
  })
})

describe('paletteItems', () => {
  it('lists AI generation and Condition first, then tools grouped by category, without the workflow tool', () => {
    const items = paletteItems([
      { name: 'write-file', description: 'w', schema: null, category: 'files' },
      { name: 'workflow', description: 'nested', schema: null, category: 'interaction' },
      { name: 'run-command', description: 'r', schema: null, category: 'commands' },
    ])
    expect(items.map((item) => item.key)).toEqual(['llm', 'condition', 'tool:write-file', 'tool:run-command'])
    expect(items[2]?.add).toEqual({ tool: 'write-file' })
  })
})

describe('categoryOf', () => {
  it('builtin tools by name, the rest from the catalog, else other', () => {
    expect(categoryOf('read-file', [])).toBe('files')
    expect(categoryOf('custom__thing', [{ name: 'custom__thing', description: '', schema: null, category: 'mcp' }])).toBe('mcp')
    expect(categoryOf('unknown', [])).toBe('other')
  })
})

describe('nextPosition', () => {
  it('right of the selected node, else a 3-column grid', () => {
    const graph = doc([START, { ...START, id: 'b', position: { x: 100, y: 50 } }])
    expect(nextPosition(graph, 4, 'b')).toEqual({ x: 420, y: 50 })
    expect(nextPosition(graph, 4, null)).toEqual({ x: 338, y: 228 })
  })
})

describe('missingRequiredCount', () => {
  it('counts empty required schema params of a tool node', () => {
    const schema = { type: 'object', required: ['path', 'content'], properties: { path: { type: 'string' }, content: { type: 'string' } } }
    const catalog = [{ name: 'write-file', description: '', schema, category: 'files' as const }]
    expect(missingRequiredCount({ type: 'tool', tool: 'write-file', params: { path: 'a.md' } }, catalog)).toBe(1)
    expect(missingRequiredCount({ type: 'tool', tool: 'write-file', params: { path: 'a.md', content: 'x' } }, catalog)).toBe(0)
  })

  it('an AI generation node needs a prompt; a condition its left operand; notes and start nothing', () => {
    expect(missingRequiredCount({ type: 'llm', prompt: '' }, [])).toBe(1)
    expect(missingRequiredCount({ type: 'llm', prompt: 'Summarise' }, [])).toBe(0)
    expect(missingRequiredCount({ type: 'condition', expr: { left: '', op: 'eq' } }, [])).toBe(1)
    expect(missingRequiredCount({ type: 'note', text: '' }, [])).toBe(0)
    expect(missingRequiredCount({ type: 'start', inputs: [] }, [])).toBe(0)
  })
})

describe('requiredParams / typesCompatible / markCompatibility', () => {
  it('required params come from the schema in order', () => {
    expect(requiredParams({ required: ['b', 'a', 'ghost'], properties: { a: {}, b: {} } })).toEqual(['b', 'a'])
    // A listed property with a default is not required from the user (read-file's offsetLine).
    expect(requiredParams({ required: ['path', 'offsetLine'], properties: { path: {}, offsetLine: { default: 0 } } })).toEqual(['path'])
    expect(requiredParams(null)).toEqual([])
  })

  it('any matches everything; otherwise only the same type', () => {
    expect(typesCompatible('any', 'object')).toBe(true)
    expect(typesCompatible('string', 'string')).toBe(true)
    expect(typesCompatible('string', 'object')).toBe(false)
  })

  it('rows are marked and children too', () => {
    const rows = markCompatibility(
      [{ reference: '{{a}}', title: 'A', kind: 'output', type: 'string', compatible: true, children: [{ reference: '{{b}}', title: 'B', kind: 'output', type: 'object', compatible: true }] }],
      'string',
    )
    expect(rows[0]?.compatible).toBe(true)
    expect(rows[0]?.children?.[0]?.compatible).toBe(false)
  })
})
