// Card W3 tests for the node card summaries (ui-workflow R16): tool name +
// parameter count, one-line condition expression, first two note lines,
// start input field names.
import { describe, expect, it } from 'vitest'

import { nodeSummary } from './summary.js'
import type { WorkflowGraphNode } from '@infinia/v2-protocol'

describe('nodeSummary (R16)', () => {
  it('shows a tool node as its tool name and parameter key count', () => {
    const node: WorkflowGraphNode = {
      id: 'read',
      type: 'tool',
      tool: 'read-file',
      params: { path: '{{input.path}}', encoding: 'utf-8' },
    }
    expect(nodeSummary(node)).toEqual({ kind: 'tool', tool: 'read-file', paramCount: 2 })
  })

  it('shows a condition expression on one line with collapsed whitespace', () => {
    const node: WorkflowGraphNode = {
      id: 'gate',
      type: 'condition',
      expr: { left: '{{nodes.read.output\n  .content}}', op: 'gt', right: ' 5\n' },
    }
    expect(nodeSummary(node)).toEqual({ kind: 'condition', expression: '{{nodes.read.output .content}} gt 5' })
  })

  it('shows an exists condition without a right operand', () => {
    const node: WorkflowGraphNode = {
      id: 'gate',
      type: 'condition',
      expr: { left: '{{input.path}}', op: 'exists' },
    }
    expect(nodeSummary(node)).toEqual({ kind: 'condition', expression: '{{input.path}} exists' })
  })

  it('shows only the first two lines of a note', () => {
    const node: WorkflowGraphNode = { id: 'n', type: 'note', text: 'first\nsecond\nthird\nfourth' }
    expect(nodeSummary(node)).toEqual({ kind: 'note', lines: ['first', 'second'] })
  })

  it('shows the start node input field names in field order', () => {
    const node: WorkflowGraphNode = {
      id: 'start',
      type: 'start',
      inputs: [
        { id: 'path', type: 'string', label: 'File', required: true },
        { id: 'limit', type: 'number', label: 'Limit' },
      ],
    }
    expect(nodeSummary(node)).toEqual({ kind: 'start', fields: ['path', 'limit'] })
  })
})
