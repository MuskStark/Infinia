/*
 * The AI co-author through the real builder (ui-workflow R30〔2026-12-21
 * 重写〕, example E25, written first): a streamed edit lands on the canvas
 * the moment its `assist.applied` arrives — while the turn is still
 * streaming — as ONE undoable history step that is not saved; back-to-back
 * edits build on each other; undo removes the last edit and redo restores
 * it; the toolbar's save PUTs the canvas; an unparsable graph is skipped
 * with a toast; untouched nodes keep their live positions; the selection
 * rides the request; the conversation survives a remount. Same jsdom
 * harness as WorkflowBuilder.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { ApiError } from '@infinia/v2-client'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import type { AssistEvent, Workflow, WorkflowGraph } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FakeApi, type FetchHandler } from '../../test/chatHarness.js'
import { resetUnsavedChangesForTests } from '../../guard/unsavedChanges.js'
import { WorkflowBuilder } from './WorkflowBuilder.js'

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  resetUnsavedChangesForTests()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const START_AT = { x: 40, y: 40 }
const START_ONLY: WorkflowGraph = {
  nodes: [{ id: 'start', type: 'start', inputs: [], position: START_AT }],
  edges: [],
}

const READ_NODE = { id: 'read', type: 'tool', tool: 'read-file', params: { path: '/a.txt' }, position: { x: 340, y: 40 } } as const
const SUMMARY_NODE = { id: 'pack', type: 'llm', prompt: '总结', position: { x: 640, y: 40 } } as const

const RECEIPT_ADD = { addedNodes: 1, removedNodes: 0, updatedNodes: 0, addedEdges: 1, removedEdges: 0 }

/** The applied-edit event of the assist stream. */
type AppliedEvent = Extract<AssistEvent, { type: 'assist.applied' }>

/** The first edit: adds `read` under start. */
function firstEdit(): AppliedEvent {
  return {
    type: 'assist.applied',
    summary: '新增读取节点',
    changedNodeIds: ['read'],
    receipt: RECEIPT_ADD,
    graph: { nodes: [{ id: 'start', type: 'start', inputs: [], position: START_AT }, READ_NODE], edges: [{ from: 'start', to: 'read' }] },
  }
}

/** The second edit of the same turn: adds `pack` under `read`. */
function secondEdit(): AppliedEvent {
  return {
    type: 'assist.applied',
    summary: '新增总结节点',
    changedNodeIds: ['pack'],
    receipt: RECEIPT_ADD,
    graph: {
      nodes: [{ id: 'start', type: 'start', inputs: [], position: START_AT }, READ_NODE, SUMMARY_NODE],
      edges: [
        { from: 'start', to: 'read' },
        { from: 'read', to: 'pack' },
      ],
    },
  }
}

interface World {
  handler: FetchHandler
  fake: FakeApi
  puts: string[]
  assistBodies: string[]
  workflow: Workflow
}

function makeWorld(graph: WorkflowGraph = START_ONLY): World {
  const workflow: Workflow = {
    id: 'w_1',
    name: '发布前检查',
    description: '先核对版本号。',
    createdAt: '2026-12-21T10:00:00Z',
    updatedAt: '2026-12-21T10:00:00Z',
    graph,
  }
  const puts: string[] = []
  const assistBodies: string[] = []
  const handler: FetchHandler = (request) => {
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1') return jsonResponse(200, workflow)
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1/runs') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/tools/catalog') {
      return jsonResponse(200, {
        items: [
          {
            name: 'read-file',
            description: 'Reads a file.',
            inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
          },
          { name: 'write-file', description: 'Writes a file.', inputSchema: null },
        ],
        nextCursor: null,
      })
    }
    if (request.method === 'POST' && pathname === '/api/v1/workflows/validate') {
      return jsonResponse(200, { valid: true, errors: [] })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/workflows/w_1') {
      puts.push(request.bodyText ?? '')
      return jsonResponse(200, { ...workflow, ...JSON.parse(request.bodyText ?? '{}'), id: 'w_1' })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return { handler, fake: createFakeApi(handler), puts, assistBodies, workflow }
}

/** Scripts the assist route: records the request body and yields `events`. */
function scriptAssist(world: World, events: readonly AssistEvent[]): void {
  vi.spyOn(world.fake.api.workflows, 'assist').mockImplementation(async function* (request) {
    world.assistBodies.push(JSON.stringify(request))
    for (const event of events) yield event
  })
}

// — jsdom layout stubs: ReactFlow measures its container and its nodes (the
// same harness as WorkflowBuilder.test.tsx). —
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
class DOMMatrixReadOnlyStub {
  readonly m22 = 1
  constructor(_transform?: string) {}
}
Object.defineProperty(window, 'DOMMatrixReadOnly', { value: DOMMatrixReadOnlyStub, configurable: true, writable: true })

function mount(world: World): ReturnType<typeof createMemoryHistory> {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const builderRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id/builder',
    component: () => <WorkflowBuilder workflowId="w_1" api={world.fake.api} />,
  })
  rootRoute.addChildren([builderRoute])
  const history = createMemoryHistory({ initialEntries: ['/workflows/w_1/builder'] })
  const router = createRouter({ routeTree: rootRoute, history })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={world.fake.api}>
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
  return history
}

describe('a canvas whose workflow is gone (R40)', () => {
  it('hands over to the entry instead of showing an error', async () => {
    const world = makeWorld()
    vi.spyOn(world.fake.api.workflows, 'getWorkflow').mockRejectedValue(
      new ApiError({ status: 404, code: 'NOT_FOUND', message: 'gone', details: null }),
    )
    const history = mount(world)
    await waitFor(() => {
      expect(history.location.pathname).toBe('/flow')
    })
    expect(part('builder-error')).toBeNull()
  })
})

const part = (name: string): HTMLElement | null => document.querySelector(`[data-part="${name}"]`)
const parts = (name: string): HTMLElement[] => Array.from(document.querySelectorAll(`[data-part="${name}"]`))

const nodeCards = (): NodeListOf<HTMLElement> => document.querySelectorAll('[data-part="builder-node-card"]')

/** Focuses the composer — which expands the card (R39) — and sends `message`. */
async function send(world: World, message: string): Promise<void> {
  await waitFor(() => {
    expect(part('builder-toolbar')).not.toBeNull()
  })
  await waitFor(() => {
    expect(nodeCards().length).toBe(world.workflow.graph.nodes.length)
  })
  const input = part('chat-composer-input') as HTMLTextAreaElement
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: message } })
  fireEvent.click(part('chat-send') as HTMLElement)
}

describe('the AI co-author through the builder (E25)', () => {
  it('lands a streamed edit on the canvas at once, as one undoable step that is not saved', async () => {
    const world = makeWorld()
    scriptAssist(world, [firstEdit(), secondEdit(), { type: 'assist.delta', text: '画好了。' }, { type: 'assist.done' }])
    mount(world)
    await send(world, '读取文件后用 AI 总结')

    // Both edits landed; nothing was PUT.
    await waitFor(() => {
      expect(nodeCards().length).toBe(3)
    })
    expect(parts('chat-edit').length).toBe(2)
    expect(world.puts).toEqual([])
    expect(part('builder-toolbar')?.textContent).toContain('3 个节点')
    expect(part('builder-toolbar')?.textContent).toContain('有未保存的更改')

    // Undo removes the last edit; redo restores it.
    fireEvent.click(part('builder-undo') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    fireEvent.click(part('builder-redo') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(3)
    })

    // The toolbar's save PUTs the canvas the AI drew.
    fireEvent.click(part('builder-save') as HTMLElement)
    await waitFor(() => {
      expect(world.puts.length).toBe(1)
    })
    const body = JSON.parse(world.puts[0] ?? '{}') as { graph: WorkflowGraph }
    expect(body.graph.nodes.map((node) => node.id)).toEqual(['start', 'read', 'pack'])
    expect(body.graph.edges).toEqual([
      { from: 'start', to: 'read' },
      { from: 'read', to: 'pack' },
    ])
    await waitFor(() => {
      expect(part('builder-toolbar')?.textContent).toContain('已保存')
    })
  })


  it('shows the canvas as the edit arrives, before the turn ends', async () => {
    const world = makeWorld()
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(world.fake.api.workflows, 'assist').mockImplementation(async function* (request) {
      world.assistBodies.push(JSON.stringify(request))
      yield firstEdit()
      await gate
      yield { type: 'assist.done' }
    })
    mount(world)
    send(world, '加一个读取节点')
    // The card is on the canvas while the stream is still open.
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    expect(part('copilot-editing')).not.toBeNull()
    expect(part('chat-send')?.getAttribute('data-state')).toBe('stop')
    await act(async () => {
      release()
    })
    await waitFor(() => {
      expect(part('copilot-editing')).toBeNull()
    })
    expect(nodeCards().length).toBe(2)
  })

  it('merges the edit with what the USER drew while the turn ran', async () => {
    // The AI is the co-pilot: a node the user adds mid-turn must survive the
    // edit that lands afterwards, and each stays its own history step.
    const world = makeWorld()
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(world.fake.api.workflows, 'assist').mockImplementation(async function* (request) {
      world.assistBodies.push(JSON.stringify(request))
      await gate
      yield firstEdit()
      yield { type: 'assist.done' }
    })
    mount(world)
    await send(world, '加一个读取节点')
    await waitFor(() => {
      expect(part('copilot-editing')).not.toBeNull()
    })
    // The user adds an AI-generation node from the palette while the turn streams.
    fireEvent.keyDown(part('builder-canvas') as HTMLElement, { key: 'n' })
    await waitFor(() => {
      expect(part('builder-palette')).not.toBeNull()
    })
    fireEvent.click(part('builder-palette-item') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    await act(async () => {
      release()
    })
    // Both are on the canvas: the user's node AND the AI's edit.
    await waitFor(() => {
      expect(nodeCards().length).toBe(3)
    })
    const ids = (): string[] => Array.from(nodeCards()).map((card) => card.getAttribute('data-node-id') ?? '')
    expect(ids()).toContain('read')
    expect(parts('chat-edit').length).toBe(1)
    // One undo removes the AI's edit only; a second removes the user's node.
    fireEvent.click(part('builder-undo') as HTMLElement)
    await waitFor(() => {
      expect(ids()).not.toContain('read')
    })
    expect(nodeCards().length).toBe(2)
    fireEvent.click(part('builder-undo') as HTMLElement)
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
    })
  })

  it('keeps the live position of a node the edit did not touch', async () => {
    // The loaded canvas has `start` at (900, 300); the server's copy says (40, 40).
    const world = makeWorld({ nodes: [{ id: 'start', type: 'start', inputs: [], position: { x: 900, y: 300 } }], edges: [] })
    scriptAssist(world, [firstEdit(), { type: 'assist.done' }])
    mount(world)
    await send(world, '加一个读取节点')
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    fireEvent.click(part('builder-save') as HTMLElement)
    await waitFor(() => {
      expect(world.puts.length).toBe(1)
    })
    const body = JSON.parse(world.puts[0] ?? '{}') as { graph: WorkflowGraph }
    expect(body.graph.nodes.find((node) => node.id === 'start')?.position).toEqual({ x: 900, y: 300 })
    expect(body.graph.nodes.find((node) => node.id === 'read')?.position).toEqual({ x: 340, y: 40 })
  })

  it('skips an edit whose graph does not parse and tells the user', async () => {
    const world = makeWorld()
    const bad = { ...firstEdit(), graph: { nodes: [{ id: 'start', type: 'start' }], edges: [] } } as unknown as AssistEvent
    scriptAssist(world, [bad, { type: 'assist.done' }])
    mount(world)
    await send(world, '随便改一下')
    await waitFor(() => {
      expect(screen.getByText('AI 的一处改动未通过校验，已跳过。')).toBeTruthy()
    })
    expect(nodeCards().length).toBe(1)
    expect(parts('chat-edit').length).toBe(0)
    expect((part('builder-undo') as HTMLButtonElement).disabled).toBe(true)
  })

  it('sends the selected node ids with the request', async () => {
    const world = makeWorld()
    scriptAssist(world, [{ type: 'assist.delta', text: '好的。' }, { type: 'assist.done' }])
    mount(world)
    await waitFor(() => {
      expect(part('builder-toolbar')).not.toBeNull()
    })
    await waitFor(() => {
      expect(nodeCards().length).toBe(1)
    })
    fireEvent.click(document.querySelector('[data-part="builder-node-card"]') as HTMLElement)
    fireEvent.focus(part('chat-composer-input') as HTMLTextAreaElement)
    expect(part('chat-selection')?.textContent).toContain('1 个节点')
    fireEvent.change(part('chat-composer-input') as HTMLTextAreaElement, { target: { value: '改这个节点' } })
    fireEvent.click(part('chat-send') as HTMLElement)
    await waitFor(() => {
      expect(world.assistBodies.length).toBe(1)
    })
    const body = JSON.parse(world.assistBodies[0] ?? '{}') as { canvas: { selection?: string[] } }
    expect(body.canvas.selection).toEqual(['start'])
  })

  it('restores the conversation when the page reopens', async () => {
    const world = makeWorld()
    scriptAssist(world, [{ type: 'assist.delta', text: '好的。' }, { type: 'assist.done' }])
    mount(world)
    await send(world, '你好')
    await waitFor(() => {
      expect(part('chat-log')?.textContent).toContain('好的。')
    })
    cleanup()
    vi.restoreAllMocks()
    const again = makeWorld()
    scriptAssist(again, [{ type: 'assist.delta', text: '又见面。' }, { type: 'assist.done' }])
    mount(again)
    // The loading row is also a builder-toolbar: wait for the composer, which
    // exists only once the page has mounted for real.
    await waitFor(() => {
      expect(part('chat-composer-input')).not.toBeNull()
    })
    fireEvent.focus(part('chat-composer-input') as HTMLTextAreaElement)
    await waitFor(() => {
      expect(part('chat-log')?.textContent).toContain('你好')
    })
    expect(part('chat-log')?.textContent).toContain('好的。')
    // The restored turn rides the next request's history.
    fireEvent.change(part('chat-composer-input') as HTMLTextAreaElement, { target: { value: '再来' } })
    fireEvent.click(part('chat-send') as HTMLElement)
    await waitFor(() => {
      expect(again.assistBodies.length).toBe(1)
    })
    const body = JSON.parse(again.assistBodies[0] ?? '{}') as { history: { role: string; content: string }[] }
    expect(body.history).toEqual([
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '好的。' },
    ])
  })

  it('folds the card away when the empty canvas pane is clicked, keeping the receipt in the peek (E25)', async () => {
    const world = makeWorld()
    scriptAssist(world, [firstEdit(), { type: 'assist.delta', text: '画好了。' }, { type: 'assist.done' }])
    mount(world)
    await send(world, '加一个读取节点')
    await waitFor(() => {
      expect(nodeCards().length).toBe(2)
    })
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('true')
    // The empty pane click is the canvas's own dismiss: the card folds to its pill.
    fireEvent.click(document.querySelector('.react-flow__pane') as HTMLElement)
    await waitFor(() => {
      expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('false')
    })
    expect(part('chat-log')).toBeNull()
    // The pill keeps the latest receipt in view without expanding the card.
    expect(part('chat-peek')?.getAttribute('data-state')).toBe('idle')
    expect(part('chat-peek')?.textContent).toContain('新增读取节点')
    expect(part('chat-peek')?.textContent).toContain('画好了。')
  })
})
