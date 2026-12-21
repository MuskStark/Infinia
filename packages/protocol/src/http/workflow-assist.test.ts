import { describe, expect, it } from 'vitest'

import {
  AssistAppliedSchema,
  AssistCanvasSchema,
  AssistEventSchema,
  AssistMessageSchema,
  AssistRequestSchema,
} from './workflow-assist.js'
import type { WorkflowGraph } from './workflow-graph.js'

/**
 * The AI 协作搭建 contracts (ui-workflow R30〔2026-12-21 重写〕): request
 * shape with its size gates (message ≤ 8 000, history ≤ 40, diagnostics
 * ≤ 100, selection ≤ 32, model ≤ 200), the applied-edit shape (summary ≤ 500,
 * receipt counts, the complete graph) and the standalone stream event union
 * with its coded failure member.
 */

function oneNodeGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', inputs: [{ id: 'path', type: 'string', label: '文件', required: true }] },
    ],
    edges: [],
  }
}

function canvas(): {
  name: string
  graph: WorkflowGraph
  description?: string
  selection?: string[]
} {
  return { name: '周报生成', graph: oneNodeGraph() }
}

describe('AssistMessageSchema', () => {
  it('accepts the two roles and rejects every other key', () => {
    expect(AssistMessageSchema.safeParse({ role: 'user', content: '加一个抓取节点' }).success).toBe(true)
    expect(AssistMessageSchema.safeParse({ role: 'assistant', content: '好的' }).success).toBe(true)
    expect(AssistMessageSchema.safeParse({ role: 'system', content: 'x' }).success).toBe(false)
    expect(AssistMessageSchema.safeParse({ role: 'user', content: 'x', extra: 1 }).success).toBe(false)
  })
})

describe('AssistCanvasSchema', () => {
  it('carries the S-10 graph shape, an optional description and selection', () => {
    expect(AssistCanvasSchema.safeParse(canvas()).success).toBe(true)
    expect(AssistCanvasSchema.safeParse({ ...canvas(), description: '说明' }).success).toBe(true)
    expect(AssistCanvasSchema.safeParse({ ...canvas(), selection: ['start'] }).success).toBe(true)
    expect(AssistCanvasSchema.safeParse({ name: 'x', graph: { nodes: 'no' } }).success).toBe(false)
    expect(AssistCanvasSchema.safeParse({ graph: oneNodeGraph() }).success).toBe(false)
    expect(AssistCanvasSchema.safeParse({ ...canvas(), selection: [''] }).success).toBe(false)
  })

  it('caps the selection at 32 ids', () => {
    const selection = Array.from({ length: 33 }, (_, i) => `n${String(i)}`)
    expect(AssistCanvasSchema.safeParse({ ...canvas(), selection }).success).toBe(false)
    expect(AssistCanvasSchema.safeParse({ ...canvas(), selection: selection.slice(0, 32) }).success).toBe(true)
  })
})

describe('AssistRequestSchema', () => {
  it('accepts a well-formed turn', () => {
    const request = {
      message: '加一个抓取节点',
      history: [{ role: 'user', content: '你好' }],
      canvas: canvas(),
      diagnostics: ['节点 draft: 引用不存在'],
    }
    expect(AssistRequestSchema.safeParse(request).success).toBe(true)
  })

  it('rejects a message over 8 000 characters', () => {
    const request = { message: 'a'.repeat(8001), history: [], canvas: canvas() }
    expect(AssistRequestSchema.safeParse(request).success).toBe(false)
    expect(AssistRequestSchema.safeParse({ ...request, message: 'a'.repeat(8000) }).success).toBe(true)
  })

  it('rejects more than 40 history turns', () => {
    const history = Array.from({ length: 41 }, () => ({ role: 'user', content: 'x' }))
    expect(AssistRequestSchema.safeParse({ message: 'm', history, canvas: canvas() }).success).toBe(false)
    expect(AssistRequestSchema.safeParse({ message: 'm', history: history.slice(0, 40), canvas: canvas() }).success).toBe(true)
  })

  it('rejects more than 100 diagnostics', () => {
    const diagnostics = Array.from({ length: 101 }, (_, i) => `问题 ${String(i)}`)
    expect(AssistRequestSchema.safeParse({ message: 'm', history: [], canvas: canvas(), diagnostics }).success).toBe(false)
    expect(
      AssistRequestSchema.safeParse({ message: 'm', history: [], canvas: canvas(), diagnostics: diagnostics.slice(0, 100) })
        .success,
    ).toBe(true)
  })

  it('rejects an empty message and unknown keys', () => {
    expect(AssistRequestSchema.safeParse({ message: '', history: [], canvas: canvas() }).success).toBe(false)
    expect(AssistRequestSchema.safeParse({ message: 'm', history: [], canvas: canvas(), other: 1 }).success).toBe(false)
  })

  it('parses without the optional model and round-trips it when present', () => {
    const request = { message: 'm', history: [], canvas: canvas() }
    expect(AssistRequestSchema.safeParse(request).success).toBe(true)
    const withModel = AssistRequestSchema.safeParse({ ...request, model: 'm_1' })
    expect(withModel.success).toBe(true)
    if (withModel.success) expect(withModel.data.model).toBe('m_1')
  })

  it('rejects non-string or empty model values', () => {
    const request = { message: 'm', history: [], canvas: canvas(), model: 'm_1' }
    expect(AssistRequestSchema.safeParse({ ...request, model: '' }).success).toBe(false)
    expect(AssistRequestSchema.safeParse({ ...request, model: 123 }).success).toBe(false)
    expect(AssistRequestSchema.safeParse({ ...request, model: null }).success).toBe(false)
  })

  it('caps the model id at 200 characters', () => {
    const request = { message: 'm', history: [], canvas: canvas() }
    expect(AssistRequestSchema.safeParse({ ...request, model: 'm'.repeat(200) }).success).toBe(true)
    expect(AssistRequestSchema.safeParse({ ...request, model: 'm'.repeat(201) }).success).toBe(false)
  })
})

describe('AssistAppliedSchema', () => {
  it('accepts a full applied edit', () => {
    const applied = {
      summary: '新增抓取节点',
      changedNodeIds: ['fetch'],
      receipt: { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 },
      graph: oneNodeGraph(),
    }
    expect(AssistAppliedSchema.safeParse(applied).success).toBe(true)
  })

  it('rejects a summary over 500 characters, an empty summary and missing parts', () => {
    const base = {
      changedNodeIds: [],
      receipt: { addedNodes: 0, removedNodes: 0, updatedNodes: 0, addedEdges: 0, removedEdges: 0 },
      graph: oneNodeGraph(),
    }
    expect(AssistAppliedSchema.safeParse({ ...base, summary: 'a'.repeat(500) }).success).toBe(true)
    expect(AssistAppliedSchema.safeParse({ ...base, summary: 'a'.repeat(501) }).success).toBe(false)
    expect(AssistAppliedSchema.safeParse({ ...base, summary: '' }).success).toBe(false)
    expect(AssistAppliedSchema.safeParse({ summary: 's' }).success).toBe(false)
    expect(
      AssistAppliedSchema.safeParse({ ...base, summary: 's', receipt: { ...base.receipt, addedNodes: -1 } }).success,
    ).toBe(false)
  })
})

describe('AssistEventSchema', () => {
  it('parses every stream event member', () => {
    const events = [
      { type: 'assist.delta', text: '好的，我来' },
      { type: 'assist.tool', id: 'call_1', name: 'inspect_current_flow', state: 'calling' },
      { type: 'assist.tool', id: 'call_2', name: 'edit_flow', state: 'done', detail: '校验通过' },
      { type: 'assist.tool', id: 'call_3', name: 'edit_flow', state: 'failed', detail: 'V-EDGE: 连线违例' },
      {
        type: 'assist.applied',
        summary: '新增抓取节点',
        changedNodeIds: ['fetch'],
        receipt: { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 },
        graph: oneNodeGraph(),
      },
      { type: 'assist.done' },
      { type: 'error', error: { code: 'LLM_REQUEST_FAILED', message: 'upstream failed' } },
    ]
    for (const event of events) {
      expect(AssistEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true)
    }
  })

  it('rejects unknown types and malformed payloads', () => {
    expect(AssistEventSchema.safeParse({ type: 'assist.delta' }).success).toBe(false)
    expect(AssistEventSchema.safeParse({ type: 'assist.done', extra: 1 }).success).toBe(false)
    expect(
      AssistEventSchema.safeParse({ type: 'assist.tool', id: 'c', name: 'n', state: 'maybe' }).success,
    ).toBe(false)
    expect(AssistEventSchema.safeParse({ type: 'error', error: { code: 'X' } }).success).toBe(false)
    expect(
      AssistEventSchema.safeParse({ type: 'assist.proposal', summary: 's', graph: oneNodeGraph() }).success,
    ).toBe(false)
  })
})
