/*
 * The AI 对话框's model picker through the real panel (ui-workflow R39
 * 〔2026-12-21 补〕, example E27, written first): the picker sits at the left
 * of the composer from the first screen, groups the synced models under
 * their providers, and the pick rides every request as `model` and is
 * remembered per workflow. A remembered model that no longer exists follows
 * the default again.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { AssistEvent, WorkflowGraph } from '@infinia/v2-protocol'

import { initI18n } from '../../../i18n/index.js'
import { ApiProvider } from '../../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FakeApi, type FetchHandler } from '../../../test/chatHarness.js'
import type { EditorDocumentData } from '../../canvas/document.js'
import type { BuilderContext, CatalogTool } from '../contracts.js'
import CopilotPanel from './CopilotPanel.js'
import { COPILOT_MODEL_PREFIX } from './copilotModel.js'

const START_ONLY: WorkflowGraph = {
  nodes: [{ id: 'start', type: 'start', inputs: [], position: { x: 40, y: 40 } }],
  edges: [],
}
const DOC: EditorDocumentData = { name: '发布前检查', graph: START_ONLY }
const CATALOG: readonly CatalogTool[] = [
  { name: 'read-file', description: 'Reads a file.', schema: { type: 'object', properties: {}, required: [] }, category: 'files' },
]

const MODELS = [
  { id: 'm_deep', providerId: 'p_acme', label: 'deep', contextWindow: 1000, maxOutput: 100 },
  { id: 'm_fast', providerId: 'p_acme', label: 'fast', contextWindow: 1000, maxOutput: 100 },
  { id: 'm_other', providerId: 'p_zeta', label: 'other', contextWindow: 1000, maxOutput: 100 },
]
const PROVIDERS = [
  { id: 'p_acme', providerType: 'openai-compatible', name: 'Acme', hasApiKey: true },
  { id: 'p_zeta', providerType: 'openai-compatible', name: 'Zeta', hasApiKey: true },
]

interface World {
  fake: FakeApi
  assist: Mock
  bodies: string[]
}

/** The routes the picker reads; everything else 404s (settings included → no default model). */
function handler(): FetchHandler {
  return (request) => {
    if (request.url.pathname === '/api/v1/models') return jsonResponse(200, { items: MODELS, nextCursor: null })
    if (request.url.pathname === '/api/v1/providers') return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no route' } })
  }
}

function mount(): World {
  const fake = createFakeApi(handler())
  const bodies: string[] = []
  const assist = vi.spyOn(fake.api.workflows, 'assist').mockImplementation(async function* (request) {
    bodies.push(JSON.stringify(request))
    const events: AssistEvent[] = [{ type: 'assist.delta', text: '好的。' }, { type: 'assist.done' }]
    for (const event of events) yield event
  })
  const ctx: BuilderContext = { api: fake.api, catalog: CATALOG, validation: { valid: true, errors: [] }, runStates: new Map() }
  const rootRoute = createRootRoute({ component: () => <Outlet /> })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => (
      <CopilotPanel
        ctx={ctx}
        doc={DOC}
        workflowId="w_1"
        selectionIds={[]}
        onApplied={() => null}
        focusNode={() => {}}
      />
    ),
  })
  rootRoute.addChildren([pageRoute])
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ['/'] }) })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApiProvider api={fake.api}>
        <RouterProvider router={router} />
      </ApiProvider>
    </QueryClientProvider>,
  )
  return { fake, assist, bodies }
}

const part = (name: string): HTMLElement | null => document.querySelector(`[data-part="${name}"]`)
const parts = (name: string): HTMLElement[] => Array.from(document.querySelectorAll(`[data-part="${name}"]`))

async function pickerReady(): Promise<void> {
  await waitFor(() => {
    expect(part('chat-model')?.querySelector('[data-part="model-picker-label"]')).not.toBeNull()
  })
}

async function openPicker(): Promise<void> {
  fireEvent.click(part('chat-model')?.querySelector('[data-part="model-picker-label"]')?.parentElement as HTMLElement)
  await waitFor(() => {
    expect(parts('model-picker-option').length).toBe(3)
  })
}

async function choose(title: string): Promise<void> {
  const option = parts('model-picker-option').find((row) => row.querySelector('[data-part="model-picker-option-title"]')?.textContent === title)
  expect(option).toBeDefined()
  fireEvent.click(option as HTMLElement)
}

async function send(text: string): Promise<Record<string, unknown>> {
  fireEvent.focus(part('chat-composer-input') as HTMLTextAreaElement)
  fireEvent.change(part('chat-composer-input') as HTMLTextAreaElement, { target: { value: text } })
  fireEvent.click(part('chat-send') as HTMLElement)
  await waitFor(() => {
    expect(bodiesOfLast().length).toBeGreaterThan(0)
  })
  return JSON.parse(lastWorld.bodies[lastWorld.bodies.length - 1] ?? '{}') as Record<string, unknown>
}

// The latest mounted world, for `send`.
let lastWorld: World
const bodiesOfLast = (): string[] => lastWorld.bodies

beforeAll(async () => {
  await initI18n()
})

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(cleanup)

describe('the AI 对话框 model picker (R39, E27)', () => {
  it('shows the picker inside the composer from the first screen, following the default model', async () => {
    lastWorld = mount()
    await pickerReady()
    expect(part('chat-composer')?.contains(part('chat-model'))).toBe(true)
    expect(part('chat-dock')?.getAttribute('data-expanded')).toBe('false')
    // No pick → no model in the request: the server uses the default model.
    const body = await send('你好')
    expect('model' in body).toBe(false)
  })

  it('groups the models under their providers and sends the picked one, remembering it', async () => {
    lastWorld = mount()
    await pickerReady()
    await openPicker()
    // One group per provider: the provider choice is the group.
    expect(parts('model-picker-group').map((group) => group.getAttribute('data-provider'))).toEqual(['p_acme', 'p_zeta'])
    await choose('fast')
    expect(part('chat-model')?.textContent).toContain('fast')
    const body = await send('用快速模型')
    expect(body.model).toBe('m_fast')
    expect(window.localStorage.getItem(`${COPILOT_MODEL_PREFIX}w_1`)).toBe('m_fast')
  })

  it('restores the pick when the page reopens and keeps sending it', async () => {
    window.localStorage.setItem(`${COPILOT_MODEL_PREFIX}w_1`, 'm_other')
    lastWorld = mount()
    await pickerReady()
    await waitFor(() => {
      expect(part('chat-model')?.textContent).toContain('other')
    })
    const body = await send('再来')
    expect(body.model).toBe('m_other')
  })

  it('follows the default again when the remembered model no longer exists', async () => {
    window.localStorage.setItem(`${COPILOT_MODEL_PREFIX}w_1`, 'm_deleted')
    lastWorld = mount()
    await pickerReady()
    await waitFor(() => {
      expect(part('chat-model')?.textContent).not.toContain('deleted')
    })
    const body = await send('你好')
    expect('model' in body).toBe(false)
  })
})
