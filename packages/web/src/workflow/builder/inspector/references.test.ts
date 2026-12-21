// Card E3 tests (written first): reference grammar checks and variable rows.
import { describe, expect, it } from 'vitest'

import { docOf, CATALOG } from './harness.js'
import { downstreamCountOf, parseReference, referenceProblem, unknownReferencesIn } from './references.js'
import { markCompatibility } from '../model.js'
import { variableRowsOf } from './variableRows.js'

describe('parseReference', () => {
  it('parses workflow inputs and node outputs, with or without braces', () => {
    expect(parseReference('{{input.topic}}')).toEqual({ kind: 'input', field: 'topic' })
    expect(parseReference('{{nodes.a.output}}')).toEqual({ kind: 'output', nodeId: 'a' })
    expect(parseReference('nodes.a.output.text')).toEqual({ kind: 'output', nodeId: 'a', field: 'text' })
    expect(parseReference('{{nodes.a.input.x}}')).toBeNull()
    expect(parseReference('plain text')).toBeNull()
  })
})

describe('referenceProblem', () => {
  const doc = docOf(
    [
      { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '主题' }] },
      { id: 'gone', type: 'note', text: 'x' },
      { id: 'g', type: 'llm', prompt: '' },
    ],
    [],
  )

  it('an existing input field resolves; a missing one is a field problem', () => {
    expect(referenceProblem('{{input.topic}}', doc, CATALOG)).toBeNull()
    expect(referenceProblem('{{input.ghost}}', doc, CATALOG)).toBe('fieldMissing')
  })

  it('a missing node is a node problem; an unknown field on a declared output is a field problem', () => {
    expect(referenceProblem('{{nodes.ghost.output}}', doc, CATALOG)).toBe('nodeMissing')
    expect(referenceProblem('{{nodes.g.output.text}}', doc, CATALOG)).toBeNull()
    expect(referenceProblem('{{nodes.g.output.ghost}}', doc, CATALOG)).toBe('fieldMissing')
    expect(referenceProblem('{{nodes.g.output}}', doc, CATALOG)).toBeNull()
  })
})

describe('unknownReferencesIn', () => {
  it('flags only the embedded references that do not resolve', () => {
    const doc = docOf([
      { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '' }] },
      { id: 'g', type: 'llm', prompt: '' },
    ])
    expect(unknownReferencesIn('Re {{input.topic}} and {{nodes.g.output.text}}', doc, CATALOG)).toEqual([])
    expect(unknownReferencesIn('Re {{input.ghost}}', doc, CATALOG)).toEqual(['{{input.ghost}}'])
  })
})

describe('downstreamCountOf', () => {
  it('counts the outgoing document edges', () => {
    const doc = docOf(
      [
        { id: 'a', type: 'llm', prompt: '' },
        { id: 'b', type: 'note', text: '' },
        { id: 'c', type: 'note', text: '' },
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ],
    )
    expect(downstreamCountOf(doc.graph, 'a')).toBe(2)
    expect(downstreamCountOf(doc.graph, 'b')).toBe(0)
  })
})

describe('variableRowsOf', () => {
  const doc = docOf(
    [
      { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '主题' }] },
      { id: 'a', type: 'llm', prompt: '', label: '撰写' },
      { id: 'n', type: 'llm', prompt: '' },
    ],
    [
      { from: 'start', to: 'a' },
      { from: 'a', to: 'n' },
    ],
  )

  it('groups workflow inputs first, then one group per upstream node with expanded outputs', () => {
    const rows = variableRowsOf(doc, 'n', CATALOG)
    expect(rows).toHaveLength(2)
    expect(rows[0]?.title).toBe('app.workflow.builder.vars.inputs')
    expect(rows[0]?.children?.map((row) => row.reference)).toEqual(['{{input.topic}}'])
    expect(rows[1]?.title).toBe('撰写')
    expect(rows[1]?.children?.map((row) => row.reference)).toEqual([
      '{{nodes.a.output}}',
      '{{nodes.a.output.text}}',
    ])
  })

  it('a node without upstreams or start inputs yields no rows', () => {
    const empty = docOf([{ id: 's', type: 'start', inputs: [] }, { id: 'n', type: 'llm', prompt: '' }])
    expect(variableRowsOf(empty, 'n', CATALOG)).toEqual([])
  })

  it('markCompatibility greys rows that cannot feed the expected type', () => {
    const rows = variableRowsOf(doc, 'n', CATALOG)
    const marked = markCompatibility(rows, 'number')
    expect(marked[0]?.children?.[0]?.compatible).toBe(false)
    expect(marked[1]?.children?.[0]?.compatible).toBe(true) // whole output is any
  })
})
