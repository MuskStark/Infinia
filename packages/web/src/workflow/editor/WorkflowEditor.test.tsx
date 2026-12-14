/*
 * Canvas editor acceptance (card W4, ui-workflow E17–E22), written first from
 * the spec examples:
 *
 *   E17  5 nodes / 4 edges render; both condition ports labelled 是/否;
 *        保存 disabled when clean, enabled after a drag; the PUT body carries
 *        the dragged node's new position.
 *   E18  the two connection refusals toast their copy and add no edge.
 *   E19  add → undo → redo; 撤销 disabled when the history is empty.
 *   E20  a validation error draws the red ring + 「1」 badge on the node and
 *        clicking the problem row selects (and centers) the node.
 *   E21  a position-less (template) graph lays out on open and shows unsaved.
 *   E22  放弃 with unsaved changes confirms and then restores the saved
 *        document; the navigation leg registers in the shared unsaved-changes
 *        registry the NavigationGuard consults.
 *
 * jsdom has no layout: a fixed-size wrapper plus a measuring ResizeObserver
 * and getBoundingClientRect stubs give ReactFlow a definite container (same
 * approach as the other browser-API mocks in this package).
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { Workflow, WorkflowGraph } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { hasUnsavedChanges, resetUnsavedChangesForTests } from '../../guard/unsavedChanges.js'
import type { CanvasControl } from './CanvasStage.js'
import { WorkflowEditor } from './WorkflowEditor.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetUnsavedChangesForTests()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

/** E17's graph: five positioned nodes, the condition carrying then + else. */
const GRAPH: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
    { id: 'read', type: 'tool', tool: 'read-file', params: {}, position: { x: 340, y: 40 } },
    {
      id: 'cond',
      type: 'condition',
      expr: { left: '{{nodes.read.output}}', op: 'contains', right: 'ok' },
      position: { x: 640, y: 40 },
    },
    { id: 'save', type: 'tool', tool: 'write-file', params: {}, position: { x: 940, y: 40 } },
    { id: 'note', type: 'note', text: 'first line\nsecond line', position: { x: 40, y: 300 } },
  ],
  edges: [
    { from: 'start', to: 'read' },
    { from: 'read', to: 'cond' },
    { from: 'cond', fromPort: 'then', to: 'save' },
    { from: 'cond', fromPort: 'else', to: 'start' },
  ],
}

const WORKFLOW: Workflow = {
  id: 'w_1',
  name: '发布前检查',
  description: '先核对版本号。',
  createdAt: nowIso(),
  updatedAt: nowIso(),
  graph: GRAPH,
}

interface RecordedRequest {
  method: string
  pathname: string
  bodyText: string | null
}

/** Fake fetch world: validate answers per test, PUT answers 200 or a 422. */
function editorWorld(options: {
  validate?: { valid: boolean; errors: Array<{ code: string; message: string; nodeId?: string }> }
} = {}): { handler: FetchHandler; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  const handler: FetchHandler = (request) => {
    requests.push({ method: request.method, pathname: request.url.pathname, bodyText: request.bodyText })
    const { pathname } = request.url
    if (request.method === 'POST' && pathname === '/api/v1/workflows/validate') {
      return jsonResponse(200, options.validate ?? { valid: true, errors: [] })
    }
    if (request.method === 'GET' && pathname === '/api/v1/mcp/servers') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, WORKFLOW)
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return { handler, requests }
}

// — jsdom layout stubs: ReactFlow measures its container and its nodes. The
// callback fires once per target, OUTSIDE the effect that observes it (a
// synchronous callback would feed a store update straight back into the
// effect that re-observes — React's update-depth guard trips). —
class MeasuringResizeObserver {
  private readonly callback: ResizeObserverCallback
  private readonly observed = new WeakSet<Element>()
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
  }
  observe(target: Element): void {
    if (this.observed.has(target)) return
    this.observed.add(target)
    setTimeout(() => {
      const entry = {
        target,
        contentRect: { width: 1200, height: 800, x: 0, y: 0, top: 0, left: 0, bottom: 800, right: 1200 },
      } as unknown as ResizeObserverEntry
      this.callback([entry], this as unknown as ResizeObserver)
    }, 0)
  }
  unobserve(): void {}
  disconnect(): void {}
}

Object.defineProperty(globalThis, 'ResizeObserver', { value: MeasuringResizeObserver, configurable: true })
Element.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
  return { x: 0, y: 0, top: 0, left: 0, bottom: 800, right: 1200, width: 1200, height: 800, toJSON: () => ({}) } as DOMRect
}

// xyflow reads the viewport zoom out of a DOMMatrix; jsdom ships neither the
// constructor nor computed transforms, so an identity matrix stub it is.
class DOMMatrixReadOnlyStub {
  readonly m22 = 1
  constructor(_transform?: string) {}
}
Object.defineProperty(window, 'DOMMatrixReadOnly', { value: DOMMatrixReadOnlyStub, configurable: true, writable: true })

function renderEditor(
  world: { handler: FetchHandler },
  onCanvasReady?: (control: CanvasControl) => void,
): void {
  const fake = createFakeApi(world.handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <div style={{ width: 1200, height: 800 }}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <WorkflowEditor
              workflow={WORKFLOW}
              api={fake.api}
              onExit={() => {}}
              {...(onCanvasReady !== undefined ? { onCanvasReady } : {})}
            />
          </DialogHost>
        </ToastHost>
      </div>
    </QueryClientProvider>,
  )
}

const canvas = (): HTMLElement => document.querySelector('[data-part="editor-canvas"]') as HTMLElement

const nodeById = (id: string): HTMLElement => {
  const found = canvas().querySelector(`[data-id="${id}"]`)
  if (found === null) throw new Error(`canvas node not found: ${id}`)
  return found as HTMLElement
}

const nodeCards = (): NodeListOf<HTMLElement> => document.querySelectorAll('[data-part="editor-node-card"]')

const saveButton = (): HTMLButtonElement => document.querySelector('[data-part="editor-save"]') as HTMLButtonElement

async function openEditor(): Promise<void> {
  await waitFor(() => {
    expect(document.querySelector('[data-part="editor-add"]')).not.toBeNull()
  })
}

/**
 * E17's drag: mousedown on the node, move, up. d3-drag attaches its follow-up
 * listeners to `event.view` and dereferences it (`view.document`), so the
 * events carry the window via an instance shadow (the jsdom constructor
 * rejects `view:` inits under vitest's vm boundary).
 */
function dragNode(id: string, dx: number, dy: number): void {
  const node = nodeById(id)
  const withView = (type: string, clientX: number, clientY: number): MouseEvent => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })
    Object.defineProperty(event, 'view', { value: window, configurable: true })
    return event
  }
  node.dispatchEvent(withView('mousedown', 100, 100))
  // First move crosses the drag threshold (start), the second actually moves
  // the node — XYDrag compares against lastPos, so the one move after start
  // is what writes the position.
  window.dispatchEvent(withView('mousemove', 101, 101))
  window.dispatchEvent(withView('mousemove', 100 + dx, 100 + dy))
  window.dispatchEvent(withView('mouseup', 100 + dx, 100 + dy))
}

describe('WorkflowEditor (W4, ui-workflow E17–E22)', () => {
  it('E17: five node cards, four edges, both condition port labels; 保存 disabled while clean', async () => {
    renderEditor(editorWorld())
    await openEditor()
    await waitFor(() => {
      expect(nodeCards().length).toBe(5)
    })
    await waitFor(() => {
      expect(canvas().querySelectorAll('.react-flow__edge').length).toBe(4)
    })
    const thenLabel = canvas().querySelector('[data-part="editor-port-label"][data-port="then"]')
    const elseLabel = canvas().querySelector('[data-part="editor-port-label"][data-port="else"]')
    expect(thenLabel?.textContent).toBe('是')
    expect(elseLabel?.textContent).toBe('否')
    // Inspector unselected: workflow name + 无问题.
    expect(document.querySelector('[data-part="inspector-workflow-name"]')?.textContent).toContain('发布前检查')
    expect(document.querySelector('[data-part="inspector-problems-ok"]')?.textContent).toContain('无问题')
    expect(saveButton().disabled).toBe(true)
  })

  it('E17: a drag enables 保存 and the PUT body carries the new position', async () => {
    const world = editorWorld()
    renderEditor(world)
    await openEditor()
    await waitFor(() => {
      expect(nodeById('read')).not.toBeNull()
    })
    dragNode('read', 40, 30)
    await waitFor(() => {
      expect(saveButton().disabled).toBe(false)
    })
    fireEvent.click(saveButton())
    await waitFor(() => {
      expect(world.requests.some((request) => request.method === 'PUT')).toBe(true)
    })
    const put = world.requests.find((request) => request.method === 'PUT')
    const body = JSON.parse(put?.bodyText ?? '{}') as {
      name?: string
      graph?: { nodes: Array<{ id: string; position?: { x: number; y: number } }> }
    }
    expect(body.name).toBe('发布前检查')
    const moved = body.graph?.nodes.find((node) => node.id === 'read')
    expect(moved?.position).toBeDefined()
    expect(moved?.position?.x).not.toBe(340)
    expect(moved?.position?.y).not.toBe(40)
  })

  it('E18: the note and self refusals toast their copy and add no edge', async () => {
    renderEditor(editorWorld(), (control) => {
      controlRef = control
    })
    await openEditor()
    await waitFor(() => {
      expect(controlRef).not.toBeNull()
    })
    const active = controlRef as CanvasControl
    // read → note is refused (便签不能连线).
    active.connect({ source: 'read', target: 'note', sourceHandle: null, targetHandle: null })
    expect(await screen.findByText('便签不能连线')).toBeTruthy()
    // read → read is refused (不能连回自己).
    active.connect({ source: 'read', target: 'read', sourceHandle: null, targetHandle: null })
    expect(await screen.findByText('不能连回自己')).toBeTruthy()
    // No edge was added: switching to JSON shows the original four.
    fireEvent.click(document.querySelector('[data-part="editor-mode-json"]') as HTMLElement)
    const textarea = await waitFor(() => {
      const found = document.querySelector('[data-part="source-editor-text"]') as HTMLTextAreaElement
      expect(found).not.toBeNull()
      return found
    })
    const graph = JSON.parse(textarea.value) as { edges: unknown[] }
    expect(graph.edges.length).toBe(4)
  })

  it('E19: add → undo → redo keeps the position; 撤销 disables when history empties', async () => {
    renderEditor(editorWorld())
    await openEditor()
    await waitFor(() => {
      expect(nodeCards().length).toBe(5)
    })
    fireEvent.click(document.querySelector('[data-part="editor-add"]') as HTMLElement)
    fireEvent.click(document.querySelector('[data-part="editor-add-tool"]') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(6)
    })
    const added = canvas().querySelector('[data-id="tool"]')
    expect(added).not.toBeNull()
    const transform = (added as HTMLElement).style.transform
    const undo = document.querySelector('[data-part="editor-undo"]') as HTMLButtonElement
    const redo = document.querySelector('[data-part="editor-redo"]') as HTMLButtonElement
    fireEvent.click(undo)
    await waitFor(() => {
      expect(nodeCards().length).toBe(5)
      expect(undo.disabled).toBe(true)
    })
    fireEvent.click(redo)
    await waitFor(() => {
      expect(nodeCards().length).toBe(6)
    })
    const restored = canvas().querySelector('[data-id="tool"]')
    expect((restored as HTMLElement).style.transform).toBe(transform)
  })

  it('E20: the validation answer draws the badge on the node and the problem row selects it', async () => {
    const world = editorWorld({
      validate: { valid: false, errors: [{ code: 'DANGLING_REF', message: 'unknown upstream', nodeId: 'read' }] },
    })
    renderEditor(world)
    await openEditor()
    const badge = await waitFor(() => {
      const found = document.querySelector('[data-part="editor-badge"]')
      expect(found?.getAttribute('data-problems')).toBe('1')
      return found as HTMLElement
    })
    expect(badge.textContent).toContain('1')
    await waitFor(() => {
      const card = nodeById('read').querySelector('[data-part="editor-node-card"]')
      expect(card?.getAttribute('data-error-count')).toBe('1')
      expect(card?.querySelector('[data-part="editor-node-error-badge"]')?.textContent).toBe('1')
    })
    // The problem row click selects the node — the inspector switches to its form.
    fireEvent.click(document.querySelector('[data-part="inspector-problem-row"]') as HTMLElement)
    await waitFor(() => {
      expect(document.querySelector('[data-part="inspector-tool-form"]')).not.toBeNull()
    })
  })

  it('E21: a position-less template graph lays out once and shows unsaved', async () => {
    const template: Workflow = {
      ...WORKFLOW,
      graph: {
        nodes: GRAPH.nodes.map((node) => {
          const { position: _dropped, ...rest } = node
          return rest as typeof node
        }),
        edges: [...GRAPH.edges],
      },
    }
    const world = editorWorld()
    const fake = createFakeApi(world.handler)
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <div style={{ width: 1200, height: 800 }}>
          <ToastHost labels={{ close: '关闭' }}>
            <DialogHost>
              <WorkflowEditor workflow={template} api={fake.api} onExit={() => {}} />
            </DialogHost>
          </ToastHost>
        </div>
      </QueryClientProvider>,
    )
    await openEditor()
    await waitFor(() => {
      expect(nodeCards().length).toBe(5)
    })
    // The start node sits at the layout origin (40, 40) — layer 0, row 0.
    expect(nodeById('start').style.transform).toContain('translate(40px, 40px)')
    expect(saveButton().disabled).toBe(false)
  })

  it('E22: 放弃 with unsaved changes confirms, restores the saved document and re-disables 保存', async () => {
    renderEditor(editorWorld())
    await openEditor()
    await waitFor(() => {
      expect(nodeById('read')).not.toBeNull()
    })
    dragNode('read', 30, 20)
    await waitFor(() => {
      expect(saveButton().disabled).toBe(false)
    })
    fireEvent.click(document.querySelector('[data-part="editor-discard"]') as HTMLElement)
    const dialog = await waitFor(() => {
      const found = document.querySelector('[role="dialog"]')
      expect(found).not.toBeNull()
      return found as HTMLElement
    })
    expect(screen.getByText('放弃未保存的改动？')).not.toBeNull()
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent === '放弃')
    expect(confirm).not.toBeNull()
    fireEvent.click(confirm as HTMLButtonElement)
    await waitFor(() => {
      expect(saveButton().disabled).toBe(true)
    })
  })

  it('E22: the editor registers unsaved changes for the shared navigation guard', async () => {
    renderEditor(editorWorld())
    await openEditor()
    await waitFor(() => {
      expect(nodeById('read')).not.toBeNull()
    })
    expect(hasUnsavedChanges()).toBe(false)
    dragNode('read', 30, 20)
    await waitFor(() => {
      expect(hasUnsavedChanges()).toBe(true)
    })
  })
})

// Set per-test by the onCanvasReady seam.
let controlRef: CanvasControl | null = null
