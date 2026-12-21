/*
 * Card E3 acceptance (written first from the card's test list): the node
 * settings body renders the catalog schema inputs with their chips, the
 * three-state source bar with its picker, the condition's twelve operators,
 * the AI generation node's advanced writes, the last-run value and the
 * delete confirm. The shell is not needed: the body renders with contract
 * props and a small document.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, afterEach, describe, expect, it } from 'vitest'
import { useState, type ReactNode } from 'react'
import type { JsonValue, WorkflowGraphNode } from '@infinia/v2-protocol'

import type { BuilderContext, NodeInspectorProps, NodeRunState } from '../contracts.js'
import { updateNode } from '../../canvas/operations.js'
import { docOf, CATALOG, initInspectorI18n, InspectorWorld, stubResizeObserver } from './harness.js'
import NodeInspector from './NodeInspector.js'

beforeAll(async () => {
  stubResizeObserver()
  await initInspectorI18n()
})

afterEach(cleanup)

interface World {
  patches: Array<{ id: string; patch: Record<string, unknown> }>
  replaced: Array<{ id: string; next: JsonValue }>
  deleted: string[]
  focused: string[]
}

function baseCtx(): BuilderContext {
  return {
    api: null,
    catalog: CATALOG,
    validation: { valid: true, errors: [] },
    runStates: new Map<string, NodeRunState>(),
  }
}

function renderInspector(nodes: WorkflowGraphNode[], edges: Parameters<typeof docOf>[1], options: { runState?: NodeRunState } = {}): World {
  const world: World = { patches: [], replaced: [], deleted: [], focused: [] }
  // The shell's contract: every patch/replace updates the document the panel
  // reads back — the harness replays it so successive edits compose.
  function Host(): ReactNode {
    const [doc, setDoc] = useState(docOf(nodes, edges))
    const props: NodeInspectorProps = {
      ctx: baseCtx(),
      doc,
      nodeId: nodes[nodes.length - 1]?.id ?? 'n',
      runState: options.runState,
      onPatch: (id, patch) => {
        world.patches.push({ id, patch: patch as Record<string, unknown> })
        setDoc(updateNode(doc, id, patch).doc)
      },
      onReplaceNode: (id, next) => {
        world.replaced.push({ id, next })
        setDoc({
          ...doc,
          graph: { ...doc.graph, nodes: doc.graph.nodes.map((entry) => (entry.id === id ? (next as WorkflowGraphNode) : entry)) },
        })
      },
      onDelete: (id) => {
        world.deleted.push(id)
      },
      onFocusNode: (id) => {
        world.focused.push(id)
      },
      onClose: () => {},
    }
    return <NodeInspector {...props} />
  }
  const ui: ReactNode = (
    <InspectorWorld>
      <Host />
    </InspectorWorld>
  )
  render(ui)
  return world
}

const TOOL: WorkflowGraphNode = { id: 'n', type: 'tool', tool: 'read-report', params: {} }

const LLM: WorkflowGraphNode = { id: 'g', type: 'llm', prompt: '' }

describe('input configuration', () => {
  it('lists the schema inputs in order with Required and type chips; enum a select; boolean a switch', () => {
    renderInspector([TOOL], [])
    const blocks = document.querySelectorAll('[data-part="field-block"]')
    expect([...blocks].map((block) => block.getAttribute('data-field'))).toEqual(['path', 'count', 'mode', 'retry', 'meta', 'tags'])
    const pathBlock = blocks[0] as HTMLElement
    expect(pathBlock.textContent).toContain('必填')
    expect(pathBlock.textContent).toContain('文本')
    // The completion chip: only `path` is required and empty.
    expect(screen.getByTestId('completion-chip').textContent).toBe('1 项必填')
    // enum → a select
    const modeSelect = (blocks[2] as HTMLElement).querySelector('select')
    expect(modeSelect).not.toBeNull()
    // boolean → a switch
    expect((blocks[3] as HTMLElement).querySelector('[data-part="manual-switch"]')).not.toBeNull()
  })

  it('the object editor refuses invalid JSON inline and keeps the stored value', () => {
    const node: WorkflowGraphNode = { ...TOOL, params: { meta: { a: 1 } } }
    const world = renderInspector([node], [])
    const textarea = screen.getByTestId('json-textarea') as HTMLTextAreaElement
    expect(textarea.value).toContain('"a"')
    fireEvent.change(textarea, { target: { value: '{broken' } })
    expect(screen.getByRole('alert').textContent).toBe('不是合法的 JSON')
    expect(world.patches).toEqual([])
  })

  it('a valid JSON change writes the parsed object through onPatch', () => {
    const world = renderInspector([TOOL], [])
    const textarea = screen.getByTestId('json-textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '{"k":2}' } })
    expect(world.patches).toEqual([{ id: 'n', patch: { params: { meta: { k: 2 } } } }])
  })
})

describe('reference state', () => {
  const UPSTREAM: WorkflowGraphNode = { id: 'a', type: 'tool', tool: 'write-file', params: {}, label: '写入' }
  const withRef: WorkflowGraphNode = { id: 'n', type: 'tool', tool: 'read-report', params: { path: '{{nodes.a.output}}' } }

  it('a stored reference shows its chip label; X clears it', () => {
    const world = renderInspector([UPSTREAM, withRef], [{ from: 'a', to: 'n' }])
    const chip = screen.getByTestId('reference-chip')
    expect(chip.textContent).toBe('写入 · 输出')
    fireEvent.click(screen.getByTestId('reference-clear'))
    expect(world.patches).toEqual([{ id: 'n', patch: { params: {} } }])
  })

  it('swap opens the tree; picking a row calls onPatch with the exact reference string', () => {
    const world = renderInspector(
      [
        { id: 'start', type: 'start', inputs: [{ id: 'topic', type: 'string', label: '主题' }] },
        UPSTREAM,
        withRef,
      ],
      [
        { from: 'start', to: 'a' },
        { from: 'a', to: 'n' },
      ],
    )
    fireEvent.click(screen.getByTestId('reference-swap'))
    const tree = document.querySelector('[data-part="variable-tree"]')
    expect(tree).not.toBeNull()
    const rows = document.querySelectorAll('[data-part="variable-row"]')
    expect(rows.length).toBeGreaterThanOrEqual(2)
    fireEvent.click(document.querySelector('[data-part="variable-row"][data-reference="{{input.topic}}"]') as HTMLElement)
    expect(world.patches).toEqual([{ id: 'n', patch: { params: { path: '{{input.topic}}' } } }])
    expect(world.focused).toEqual([])
  })

  it('picking a node reference also focuses that node', () => {
    const world = renderInspector([UPSTREAM, withRef], [{ from: 'a', to: 'n' }])
    fireEvent.click(screen.getByTestId('reference-swap'))
    fireEvent.click(document.querySelector('[data-part="variable-row"][data-reference="{{nodes.a.output}}"]') as HTMLElement)
    expect(world.patches).toEqual([{ id: 'n', patch: { params: { path: '{{nodes.a.output}}' } } }])
    expect(world.focused).toEqual(['a'])
  })

  it('an unknown stored reference draws the red line under the input', () => {
    const ghost: WorkflowGraphNode = { id: 'n', type: 'tool', tool: 'read-report', params: { path: '{{nodes.gone.output.x}}' } }
    renderInspector([ghost], [])
    expect(screen.getByTestId('reference-problem').textContent).toBe('引用的节点已不在画布上。')
  })
})

describe('expression state', () => {
  it('a string with embedded references shows the expression textarea and flags an unknown one', () => {
    const node: WorkflowGraphNode = { id: 'n', type: 'tool', tool: 'read-report', params: { path: 'see {{input.missing}}' } }
    renderInspector([node], [])
    expect(document.querySelector('[data-part="expression-editor"]')).not.toBeNull()
    expect(screen.getByTestId('expression-unknown').textContent).toContain('{{input.missing}}')
  })

  it('switching a manual value to Expression reveals the raw text editor', () => {
    const world = renderInspector([{ id: 'n', type: 'tool', tool: 'read-report', params: { path: 'plain' } }], [])
    const pathBlock = document.querySelector('[data-field="path"]') as HTMLElement
    fireEvent.click(pathBlock.querySelector('[data-testid="source-expression"]') as HTMLElement)
    const editor = pathBlock.querySelector('[data-part="expression-editor"]') as HTMLElement | null
    expect(editor).not.toBeNull()
    const textarea = (editor as HTMLElement).querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.value).toBe('plain')
    fireEvent.change(textarea, { target: { value: 'x {{input.topic}}' } })
    fireEvent.blur(textarea)
    awaitWaitForPatch(world, 'n', { params: { path: 'x {{input.topic}}' } })
  })
})

describe('condition node', () => {
  const CONDITION: WorkflowGraphNode = { id: 'c', type: 'condition', expr: { left: '', op: 'eq', right: '' } }

  it('the operator select offers the twelve operators', () => {
    renderInspector([CONDITION], [])
    const select = screen.getByTestId('operator-select') as HTMLSelectElement
    expect(select.options).toHaveLength(12)
  })

  it('choosing an empty-check operator hides the right operand and drops it', () => {
    const world = renderInspector([CONDITION], [])
    const select = screen.getByTestId('operator-select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'exists' } })
    expect(world.patches).toEqual([{ id: 'c', patch: { expr: { left: '', op: 'exists' } } }])
  })

  it('a stored exists op renders no right field at all', () => {
    renderInspector([{ id: 'c', type: 'condition', expr: { left: 'x', op: 'exists' } }], [])
    expect(document.querySelector('[data-field="right"]')).toBeNull()
    // The left operand stays editable with its source bar.
    expect(document.querySelector('[data-field="left"]')).not.toBeNull()
  })
})

describe('AI generation node', () => {
  it('shows the prompt block and its advanced inputs', () => {
    renderInspector([LLM], [])
    expect(document.querySelector('[data-field="prompt"]')).not.toBeNull()
    const summary = screen.getByText('高级').closest('summary') as HTMLElement
    fireEvent.click(summary)
    expect(document.querySelector('[data-field="system"]')).not.toBeNull()
    expect(document.querySelector('[data-field="temperature"]')).not.toBeNull()
    expect(document.querySelector('[data-field="responseSchema"]')).not.toBeNull()
  })

  it('Advanced writes via onReplaceNode keeping the other fields', () => {
    const node: WorkflowGraphNode = { id: 'g', type: 'llm', prompt: 'Summarise', system: 'Be brief' }
    const world = renderInspector([node], [])
    fireEvent.click((screen.getByText('高级').closest('summary')) as HTMLElement)
    const temperature = document.querySelector('[data-field="temperature"] input') as HTMLInputElement
    fireEvent.change(temperature, { target: { value: '1.5' } })
    fireEvent.blur(temperature)
    expect(world.replaced[0]?.next).toEqual({ id: 'g', type: 'llm', prompt: 'Summarise', system: 'Be brief', temperature: 1.5 })
    // The prompt block edits through onReplaceNode too.
    const prompt = document.querySelector('[data-field="prompt"] textarea') as HTMLTextAreaElement
    fireEvent.change(prompt, { target: { value: 'Write it' } })
    fireEvent.blur(prompt)
    expect(world.replaced[1]?.next).toEqual({ id: 'g', type: 'llm', prompt: 'Write it', system: 'Be brief', temperature: 1.5 })
  })
})

describe('output configuration', () => {
  it('an AI generation node lists text, plus data only with a response schema; the last run renders as a bounded pre', () => {
    renderInspector([LLM], [], { runState: { status: 'completed', output: '{"text":"hi"}' } })
    const rows = document.querySelectorAll('[data-part="output-row"]')
    expect([...rows].map((row) => row.getAttribute('data-output'))).toEqual(['text'])
    expect(screen.getByText('上次运行的值')).not.toBeNull()
    expect(screen.getByTestId('last-run-output').textContent).toBe('{"text":"hi"}')
    cleanup()
    const withSchema: WorkflowGraphNode = { id: 'g', type: 'llm', prompt: '', responseSchema: { type: 'object' } }
    renderInspector([withSchema], [])
    const rowsWithSchema = document.querySelectorAll('[data-part="output-row"]')
    expect([...rowsWithSchema].map((row) => row.getAttribute('data-output'))).toEqual(['text', 'data'])
  })

  it('a tool without a declared output schema shows the no-output note and the downstream count', () => {
    renderInspector([{ id: 'n', type: 'tool', tool: 'write-file', params: {} }], [])
    expect(screen.getByText('该节点未声明输出字段；下游节点仍可绑定其完整结果。')).not.toBeNull()
    expect(screen.getByTestId('downstream-count').textContent).toBe('把本节点的输出连给下游才能使用')
  })
})

describe('header', () => {
  it('an unavailable tool draws the red alert; delete asks for confirmation first', async () => {
    const world = renderInspector([{ id: 'n', type: 'tool', tool: 'ghost-tool', params: {} }], [])
    expect(screen.getByTestId('tool-unavailable').textContent).toContain('该工具已停用或已卸载')
    fireEvent.click(screen.getByTestId('node-delete'))
    expect(await screen.findByText('删除节点？')).not.toBeNull()
    // Cancel keeps the node.
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => {
      expect(screen.queryByText('删除节点？')).toBeNull()
    })
    expect(world.deleted).toEqual([])
    // Confirm deletes.
    fireEvent.click(screen.getByTestId('node-delete'))
    await screen.findByText('删除节点？')
    const buttons = screen.getAllByRole('button', { name: '删除' })
    fireEvent.click(buttons[buttons.length - 1] as HTMLElement)
    await waitFor(() => {
      expect(world.deleted).toEqual(['n'])
    })
  })
})

/** Asserts the committed edit landed as exactly one patch. */
function awaitWaitForPatch(world: World, id: string, patch: Record<string, unknown>): void {
  expect(world.patches).toEqual([{ id, patch }])
}
