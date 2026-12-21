/*
 * Builder acceptance (card E2, written first from the card's test list):
 * toolbar name/count/unsaved dot; one panel at a time; `n` opens the palette;
 * undo/redo; the sticky note; the palette's AI-first grouped list; a palette
 * double-click adds next to the selection with an edge; a drag drop lands at
 * the drop point; the missing-input / parallel-root chips; the empty state;
 * a node click opens its panel; save PUTs the graph and clears the draft; a
 * draft is offered for recovery; unsaved changes register for the guard.
 * jsdom layout: the deleted editor test's measuring-observer harness.
 */
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { Workflow, WorkflowGraph } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { hasUnsavedChanges, resetUnsavedChangesForTests } from '../../guard/unsavedChanges.js'
import { WorkflowBuilder } from './WorkflowBuilder.js'
import { DRAFT_KEY_PREFIX } from './drafts.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetUnsavedChangesForTests()
  window.localStorage.clear()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

/** The start-only graph (a fresh workflow) for most cases. */
const START_ONLY: WorkflowGraph = {
  nodes: [{ id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } }],
  edges: [],
}

/** A graph with an unconnected tool missing its required input. */
const NEEDS_INPUT: WorkflowGraph = {
  nodes: [
    { id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } },
    { id: 'read', type: 'tool', tool: 'read-file', params: {}, position: { x: 340, y: 40 } },
    { id: 'write', type: 'tool', tool: 'write-file', params: {}, position: { x: 340, y: 240 } },
  ],
  edges: [],
}

function makeWorkflow(graph: WorkflowGraph): Workflow {
  return {
    id: 'w_1',
    name: '发布前检查',
    description: '先核对版本号。',
    createdAt: nowIso(),
    updatedAt: nowIso(),
    graph,
  }
}

const CATALOG_ITEMS = [
  {
    name: 'read-file',
    description: 'Reads a text file.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, offsetLine: { type: 'number', default: 0 } },
      required: ['path', 'offsetLine'],
    },
  },
  {
    name: 'write-file',
    description: 'Writes a text file.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: [] },
  },
]

/** The requests the world records: method, path and body text. */
interface SavedRequest {
  method: string
  pathname: string
  bodyText: string | null
}

function builderWorld(graph: WorkflowGraph = START_ONLY): {
  handler: FetchHandler
  requests: SavedRequest[]
} {
  const workflow = makeWorkflow(graph)
  const requests: SavedRequest[] = []
  const handler: FetchHandler = (request) => {
    requests.push({ method: request.method, pathname: request.url.pathname, bodyText: request.bodyText })
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: [workflow], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, workflow)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1/runs') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/tools/catalog') {
      return jsonResponse(200, { items: CATALOG_ITEMS, nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/workflows/validate') {
      return jsonResponse(200, { valid: true, errors: [] })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, { ...workflow, name: JSON.parse(request.bodyText ?? '{}').name ?? workflow.name })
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

function renderBuilder(
  world: { handler: FetchHandler },
  graph: WorkflowGraph = START_ONLY,
): void {
  const fake = createFakeApi(world.handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const builderRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id/builder',
    component: () => <WorkflowBuilder workflowId="w_1" api={fake.api} />,
  })
  rootRoute.addChildren([builderRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/workflows/w_1/builder'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <div style={{ width: 1200, height: 800 }}>
              <RouterProvider router={router} />
            </div>
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

const canvas = (): HTMLElement => document.querySelector('[data-part="builder-canvas"]') as HTMLElement

const nodeById = (id: string): HTMLElement => {
  const found = canvas().querySelector(`[data-id="${id}"]`)
  if (found === null) throw new Error(`canvas node not found: ${id}`)
  return found as HTMLElement
}

const nodeCards = (): NodeListOf<HTMLElement> => document.querySelectorAll('[data-part="builder-node-card"]')

const part = (name: string): HTMLElement | null => document.querySelector(`[data-part="${name}"]`)

async function openBuilder(graph: WorkflowGraph = START_ONLY): Promise<SavedRequest[]> {
  const world = builderWorld(graph)
  renderBuilder(world, graph)
  const requests = world.requests
  await waitFor(() => {
    expect(part('builder-toolbar')).not.toBeNull()
  })
  await waitFor(() => {
    expect(nodeCards().length).toBe(graph.nodes.length)
  })
  return requests
}

const saveButton = (): HTMLButtonElement => part('builder-save') as HTMLButtonElement

describe('WorkflowBuilder (card E2)', () => {
  it('renders the toolbar with name, node count, saved subtitle and no dot while clean', async () => {
    await openBuilder()
    expect(part('builder-title')?.textContent).toBe('发布前检查')
    expect(part('builder-subtitle')?.textContent).toContain('1 个节点')
    expect(part('builder-subtitle')?.textContent).toContain('已保存')
    expect(part('builder-dirty-dot')).toBeNull()
    expect(saveButton().disabled).toBe(true)
  })

  it('marks dirty after a change: the orange dot shows and 保存工作流 enables', async () => {
    await openBuilder()
    fireEvent.click(part('builder-add-note') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    expect(part('builder-dirty-dot')).not.toBeNull()
    expect(part('builder-subtitle')?.textContent).toContain('未保存')
    await waitFor(() => {
      expect(saveButton().disabled).toBe(false)
    })
  })

  it('keeps at most one floating panel open: the palette replaces the node panel', async () => {
    await openBuilder()
    // A node click opens its settings…
    fireEvent.click(nodeById('start'))
    await waitFor(() => {
      expect(part('builder-panel-start')).not.toBeNull()
    })
    // …then Add node swaps it for the palette.
    fireEvent.click(part('builder-add') as HTMLElement)
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
    expect(part('builder-panel-start')).toBeNull()
    // Esc closes the palette again.
    fireEvent.keyDown(canvas(), { key: 'Escape' })
    await waitFor(() => {
      expect(part('builder-palette')).toBeNull()
    })
  })

  it('`n` opens the palette and focuses its search', async () => {
    await openBuilder()
    fireEvent.keyDown(canvas(), { key: 'n' })
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
    expect(document.activeElement === document.querySelector('[data-part="builder-palette-search"]')).toBe(true)
  })

  it('undo/redo follow the document and their buttons gate on the stacks', async () => {
    await openBuilder()
    const undo = part('builder-undo') as HTMLButtonElement
    const redo = part('builder-redo') as HTMLButtonElement
    expect(undo.disabled).toBe(true)
    expect(redo.disabled).toBe(true)
    fireEvent.click(part('builder-add-note') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
      expect(undo.disabled).toBe(false)
    })
    fireEvent.click(undo)
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
      expect(undo.disabled).toBe(true)
      expect(redo.disabled).toBe(false)
    })
    fireEvent.click(redo)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
  })

  it('Add sticky note adds a note card', async () => {
    await openBuilder()
    fireEvent.click(part('builder-add-note') as HTMLElement)
    await waitFor(() => {
      expect(canvas().querySelector('[data-id="note"]')).not.toBeNull()
    })
  })

  it('lists AI generation first and groups the catalog tools', async () => {
    await openBuilder()
    fireEvent.click(part('builder-add') as HTMLElement)
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
    const keys = [...document.querySelectorAll('[data-part="builder-palette-item"]')].map(
      (item) => item.getAttribute('data-palette-key'),
    )
    expect(keys[0]).toBe('llm')
    expect(keys[1]).toBe('condition')
    expect(keys).toContain('tool:read-file')
    expect(keys).toContain('tool:write-file')
    // The Flow Control section offers the start node, disabled (it exists).
    const startRow = document.querySelector('[data-part="builder-palette-start"]') as HTMLButtonElement
    expect(startRow.disabled).toBe(true)
    expect(startRow.textContent).toContain('此工作流已有唯一的开始节点。')
  })

  it('a palette click adds next to the selected node and connects it', async () => {
    await openBuilder()
    fireEvent.click(nodeById('start'))
    fireEvent.click(part('builder-add') as HTMLElement)
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
    const item = document.querySelector('[data-palette-key="llm"]') as HTMLElement
    // A double-click is two clicks: only one node is added (R34).
    fireEvent.click(item)
    fireEvent.click(item)
    await waitFor(() => {
      expect(canvas().querySelector('[data-id="llm"]')).not.toBeNull()
    })
    // The new node was selected and its panel opened; the palette closed.
    await waitFor(() => {
      expect(part('builder-panel-node')).not.toBeNull()
      expect(part('builder-palette')).toBeNull()
    })
    // The auto-connect edge start → llm exists.
    await waitFor(() => {
      expect(canvas().querySelectorAll('.react-flow__edge').length).toBe(1)
    })
    // Positioned right of the start node (x = 40 + 320).
    const transform = (canvas().querySelector('[data-id="llm"]') as HTMLElement).style.transform
    expect(transform).toContain('translate(360px, 40px)')
  })

  it('a palette drag drop adds the node at the drop point', async () => {
    await openBuilder()
    // jsdom's DragEvent drops MouseEventInit coordinates with a plain-object
    // dataTransfer, so the drop event is built with explicit properties.
    const drop = createEvent.drop(canvas())
    Object.defineProperty(drop, 'clientX', { value: 800 })
    Object.defineProperty(drop, 'clientY', { value: 500 })
    Object.defineProperty(drop, 'dataTransfer', {
      value: {
        getData: (type: string) => (type === 'application/x-infinia-node' ? JSON.stringify('llm') : ''),
        dropEffect: 'move',
        effectAllowed: 'move',
      },
    })
    fireEvent(canvas(), drop)
    await waitFor(() => {
      expect(canvas().querySelector('[data-id="llm"]')).not.toBeNull()
    })
    // At the drop point (flow ≈ client − 90/− 36), not on the palette grid.
    const transform = (canvas().querySelector('[data-id="llm"]') as HTMLElement).style.transform
    const x = Number.parseFloat(transform.replace(/^translate\(([\d.]+)px.*$/, '$1'))
    expect(x).toBeGreaterThan(400)
  })

  it('shows the missing-input chip (orange) and the parallel-roots chip (neutral)', async () => {
    await openBuilder(NEEDS_INPUT)
    await waitFor(() => {
      expect(part('builder-chip-need-input')).not.toBeNull()
    })
    expect(part('builder-chip-need-input')?.getAttribute('data-count')).toBe('1')
    expect(part('builder-chip-need-input')?.textContent).toContain('1 个节点待填写输入')
    expect(part('builder-chip-parallel')?.getAttribute('data-count')).toBe('2')
  })

  it('shows the empty state on a start-only graph and its 添加节点 opens the palette', async () => {
    await openBuilder()
    expect(part('builder-empty')).not.toBeNull()
    expect(part('builder-empty')?.textContent).toContain('搭建你的第一个工作流')
    expect(part('builder-empty')?.textContent).toContain('打开模板')
    fireEvent.click(part('builder-empty-add') as HTMLElement)
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
  })

  it('clicking the start node opens the start settings panel', async () => {
    await openBuilder()
    fireEvent.click(nodeById('start'))
    await waitFor(() => {
      expect(part('builder-panel-start')).not.toBeNull()
    })
  })

  it('save PUTs {name, graph} and clears the draft', async () => {
    const requests = await openBuilder()
    fireEvent.click(part('builder-add-note') as HTMLElement)
    await waitFor(() => {
      expect(saveButton().disabled).toBe(false)
    })
    // A draft is written 500 ms after the change.
    const key = `${DRAFT_KEY_PREFIX}w_1`
    await waitFor(() => {
      expect(window.localStorage.getItem(key)).not.toBeNull()
    }, { timeout: 3000 })
    fireEvent.click(saveButton())
    await waitFor(() => {
      expect(requests.some((request) => request.method === 'PUT')).toBe(true)
    })
    const put = requests.find((request) => request.method === 'PUT')
    const body = JSON.parse(put?.bodyText ?? '{}') as {
      name?: string
      graph?: { nodes: unknown[] }
    }
    expect(body.name).toBe('发布前检查')
    expect(body.graph?.nodes.length).toBe(2)
    // 200 → the document is saved and the draft is gone.
    await waitFor(() => {
      expect(window.localStorage.getItem(key)).toBeNull()
    })
    await waitFor(() => {
      expect(saveButton().disabled).toBe(true)
    })
    expect(await screen.findByText('已保存')).toBeTruthy()
  })

  it('writes a draft after a change and offers recovery on reopen', async () => {
    const world = builderWorld()
    renderBuilder(world)
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
    })
    fireEvent.click(part('builder-add-note') as HTMLElement)
    const key = `${DRAFT_KEY_PREFIX}w_1`
    await waitFor(() => {
      expect(window.localStorage.getItem(key)).not.toBeNull()
    }, { timeout: 3000 })
    cleanup()
    // Reopen: the recovery prompt appears; 恢复 brings the note back.
    renderBuilder(world)
    const dialog = await waitFor(() => {
      const found = document.querySelector('[role="dialog"]')
      expect(found).not.toBeNull()
      return found as HTMLElement
    })
    expect(dialog.textContent).toContain('恢复本地草稿？')
    const confirm = [...dialog.querySelectorAll('button')].find((button) => button.textContent === '恢复')
    expect(confirm).not.toBeNull()
    fireEvent.click(confirm as HTMLButtonElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
  })

  it('drops a stale draft (different baseUpdatedAt) without prompting', async () => {
    const world = builderWorld()
    renderBuilder(world)
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
    })
    const key = `${DRAFT_KEY_PREFIX}w_1`
    window.localStorage.setItem(
      key,
      JSON.stringify({ version: 1, savedAt: nowIso(), baseUpdatedAt: '2020-01-01T00:00:00Z', doc: { name: 'x', graph: START_ONLY } }),
    )
    cleanup()
    renderBuilder(world)
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
    })
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(window.localStorage.getItem(key)).toBeNull()
  })

  it('registers unsaved changes for the shared navigation guard while dirty', async () => {
    await openBuilder()
    expect(hasUnsavedChanges()).toBe(false)
    fireEvent.click(part('builder-add-note') as HTMLElement)
    await waitFor(() => {
      expect(hasUnsavedChanges()).toBe(true)
    })
  })
})
