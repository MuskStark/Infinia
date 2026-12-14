/*
 * F3.2/W4 editor acceptance through the JSON mode (ui-workflow R3/R15):
 * opening 编辑 shows the canvas editor; switching to JSON shows the
 * serialized graph; a non-JSON text fails client-side with an inline error
 * and no request; a server 422 lists `details.errors[]` (code + message) and
 * keeps the editor open; a valid graph PUTs {name, graph} with a saved toast
 * and re-disables 保存 (the editor stays open — R15's edit mode persists).
 * Fake fetch — no network, and no run stream: the workflow has no runs yet,
 * so nothing subscribes.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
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

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { WorkflowRunPage } from './WorkflowRunPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const nowIso = (): string => new Date().toISOString()

const WORKFLOW = {
  id: 'w_1',
  name: '发布前检查',
  createdAt: nowIso(),
  updatedAt: nowIso(),
  graph: {
    nodes: [
      { id: 'start', type: 'start', inputs: [] },
      { id: 'read', type: 'tool', tool: 'read-file', params: {}, label: '核对版本号' },
    ],
    edges: [{ from: 'start', to: 'read' }],
  },
} as const

function editorWorld(): {
  handler: FetchHandler
  requests: Array<{ method: string; pathname: string; bodyText: string | null }>
} {
  const requests: Array<{ method: string; pathname: string; bodyText: string | null }> = []
  const handler: FetchHandler = (request) => {
    requests.push({ method: request.method, pathname: request.url.pathname, bodyText: request.bodyText })
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workflows') {
      return jsonResponse(200, { items: [WORKFLOW], nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1') {
      return jsonResponse(200, WORKFLOW)
    }
    if (request.method === 'GET' && pathname === '/api/v1/workflows/w_1/runs') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'POST' && pathname === '/api/v1/workflows/validate') {
      return jsonResponse(200, { valid: true, errors: [] })
    }
    if (request.method === 'GET' && pathname === '/api/v1/mcp/servers') {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    if (request.method === 'PUT' && pathname === '/api/v1/workflows/w_1') {
      const body = JSON.parse(request.bodyText ?? '{}') as { graph?: { nodes?: Array<{ tool?: string }> } }
      if (JSON.stringify(body.graph ?? {}).includes('ghost-tool')) {
        return jsonResponse(422, {
          error: {
            code: 'UNPROCESSABLE_WORKFLOW_INVALID',
            message: 'compile failed',
            details: { errors: [{ code: 'UNKNOWN_TOOL', tool: 'ghost-tool', message: 'unknown tool ghost-tool' }] },
          },
        })
      }
      return jsonResponse(200, { ...WORKFLOW, name: '发布前检查 v2' })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
  return { handler, requests }
}

function renderRunPage(handler: FetchHandler): void {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const detailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/workflows/$id',
    component: () => <WorkflowRunPage workflowId="w_1" />,
  })
  rootRoute.addChildren([detailRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/workflows/w_1'] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>
            <RouterProvider router={router} />
          </DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

/** Opens the edit mode and switches it to the JSON view. */
async function openJsonView(): Promise<HTMLTextAreaElement> {
  await waitFor(() => {
    expect(document.querySelector('[data-part="run-edit"]')).not.toBeNull()
  })
  fireEvent.click(document.querySelector('[data-part="run-edit"]') as HTMLElement)
  await waitFor(() => {
    expect(document.querySelector('[data-part="editor-mode-json"]')).not.toBeNull()
  })
  fireEvent.click(document.querySelector('[data-part="editor-mode-json"]') as HTMLElement)
  return await waitFor(() => {
    const found = document.querySelector('[data-part="source-editor-text"]')
    expect(found).not.toBeNull()
    return found as HTMLTextAreaElement
  })
}

const saveButton = (): HTMLButtonElement => document.querySelector('[data-part="editor-save"]') as HTMLButtonElement

describe('WorkflowRunPage editor JSON mode (F3.2 R3 / W4 R15)', () => {
  it('labels the editor buttons with localized copy, never a raw i18n key', async () => {
    renderRunPage(editorWorld().handler)
    await openJsonView()
    expect(saveButton().textContent).toBe('保存')
    expect(document.querySelector('[data-part="editor-discard"]')?.textContent).toBe('放弃')
  })

  it('opens with the serialized graph, rejects non-JSON locally without a request', async () => {
    const world = editorWorld()
    renderRunPage(world.handler)
    const textarea = await openJsonView()
    expect(textarea.value).toContain('"read"')

    fireEvent.change(textarea, { target: { value: '{bad' } })
    fireEvent.click(saveButton())
    await waitFor(() => {
      expect(document.querySelector('[data-part="source-editor-parse-error"]')).not.toBeNull()
    })
    expect(world.requests.some((request) => request.method === 'PUT')).toBe(false)
    // The editor stays open (R3: 不关闭编辑器).
    expect(document.querySelector('[data-part="source-editor-text"]')).not.toBeNull()
  })

  it('lists the 422 diagnostics (code + message) and keeps the editor open', async () => {
    const world = editorWorld()
    renderRunPage(world.handler)
    const textarea = await openJsonView()
    const broken = JSON.parse(JSON.stringify(WORKFLOW.graph)) as { nodes: Array<{ tool?: string }> }
    broken.nodes[1]!.tool = 'ghost-tool'
    fireEvent.change(textarea, { target: { value: JSON.stringify(broken) } })
    fireEvent.click(saveButton())
    await waitFor(() => {
      const list = document.querySelector('[data-part="source-editor-diagnostics"]')
      expect(list).not.toBeNull()
      expect(list?.textContent).toContain('UNKNOWN_TOOL')
      expect(list?.textContent).toContain('unknown tool ghost-tool')
    })
    expect(document.querySelector('[data-part="source-editor-text"]')).not.toBeNull()
    const put = world.requests.find((request) => request.method === 'PUT')
    expect(put?.pathname).toBe('/api/v1/workflows/w_1')
  })

  it('saves a valid graph through PUT {name, graph}, toasts, and re-disables 保存', async () => {
    const world = editorWorld()
    renderRunPage(world.handler)
    const textarea = await openJsonView()
    const graph = JSON.parse(JSON.stringify(WORKFLOW.graph))
    fireEvent.change(textarea, { target: { value: JSON.stringify(graph) } })
    fireEvent.click(saveButton())
    expect(await screen.findByText('已保存')).toBeTruthy()
    // The PUT body carries the workflow name next to the parsed graph.
    const puts = world.requests.filter((request) => request.method === 'PUT')
    expect(puts.length).toBe(1)
    const body = JSON.parse(puts[0]?.bodyText ?? '{}') as { name?: string; graph?: unknown }
    expect(body.name).toBe('发布前检查')
    expect(body.graph).toEqual(WORKFLOW.graph)
    // R15: the edit mode stays; the saved snapshot re-disables 保存.
    expect(document.querySelector('[data-part="source-editor-text"]')).not.toBeNull()
    await waitFor(() => {
      expect(saveButton().disabled).toBe(true)
    })
  })
})
