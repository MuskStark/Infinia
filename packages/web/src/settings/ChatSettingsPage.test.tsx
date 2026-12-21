/*
 * Chat settings page (specs/web/SPEC.md R8 card W1 + R28): the 默认模型
 * section's real page carries the `chat` group's default-model picker and
 * default-sandbox segmented control (R28: every change PATCHes only the
 * touched `chat` sub-object, E45/E46; empty catalog renders the provider
 * link, E47) and the `memory` group's switch and scope select (E9/E10).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { DialogHost, ToastHost } from '@infinia/v2-ui'
import { DEFAULT_CONTEXT_SETTINGS, DEFAULT_BUDGET_SETTINGS, DEFAULT_MEMORY_SETTINGS, type Model, type Provider, type SettingsDocument } from '@infinia/v2-protocol'

import { SETTINGS_QUERY_KEY } from '../chat/session/queries.js'
import { ApiProvider } from '../chat/session/api.js'
import { installMenuDomStubs } from '../chat/header/harness.js'
import { createFakeApi, jsonResponse, type RecordedRequest } from '../test/chatHarness.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { ChatSettingsPage } from './ChatSettingsPage.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const DOC: SettingsDocument = {
  appearance: { theme: 'system', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: null, defaultSandbox: 'workspace-write' },
  client: {},
  memory: DEFAULT_MEMORY_SETTINGS,
  // specs/projects R9 (card P1): the new settings group.
  projects: { lastProjectId: null },
  budget: DEFAULT_BUDGET_SETTINGS,
  context: DEFAULT_CONTEXT_SETTINGS,
  system: { dataDir: '/data', version: '1.2.0' },
}

/**
 * A minimal route tree carrying /settings/$section: R28's empty-state link
 * is a router Link, so the page mounts under a router here exactly as
 * SettingsPage mounts it in the app.
 */
function renderWithProviders(ui: ReactNode): void {
  const rootRoute = createRootRoute()
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: 'settings/$section',
    component: () => ui,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([settingsRoute]),
    history: createMemoryHistory({ initialEntries: ['/settings/chat'] }),
  })
  render(<RouterProvider router={router} />)
}

/** Stateful fake: PATCH deep-merges the memory group so a refetch shows it. */
function renderPage(): { requests: RecordedRequest[]; queryClient: QueryClient } {
  const record: RecordedRequest[] = []
  const memory: Record<string, unknown> = { ...DOC.memory }
  const { api } = createFakeApi((request) => {
    record.push(request)
    if (request.method === 'PATCH' && request.url.pathname === '/api/v1/settings') {
      Object.assign(memory, JSON.parse(request.bodyText ?? '{}').memory as Record<string, unknown>)
    }
    return jsonResponse(200, { ...DOC, memory: { ...memory } })
  })
  const queryClient = new QueryClient()
  renderWithProviders(
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>
              <ChatSettingsPage />
            </ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>,
  )
  return { requests: record, queryClient }
}

/** The switch renders from defaults before the document arrives; wait for it. */
async function waitSettingsLoaded(queryClient: QueryClient): Promise<void> {
  await waitFor(() => {
    expect(queryClient.getQueryState(SETTINGS_QUERY_KEY)?.status).toBe('success')
  })
}

describe('ChatSettingsPage memory section (specs/web R8)', () => {
  it('renders the page body as exactly one content column (R128 ②, E246)', async () => {
    renderPage()
    await screen.findByRole('heading', { name: '记忆' })
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the memory switch on with 本项目 active by default', async () => {
    renderPage()
    expect(await screen.findByRole('heading', { name: '记忆' })).toBeTruthy()
    const sw = screen.getByRole('switch', { name: '自动从对话中保存有用的事实' })
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: '本项目' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '所有项目' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('turning the switch off PATCHes only memory.autoExtract and hides the scope row', async () => {
    const { requests, queryClient } = renderPage()
    await waitSettingsLoaded(queryClient)
    fireEvent.click(screen.getByRole('switch', { name: '自动从对话中保存有用的事实' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ memory: { autoExtract: false } }))
    })
    // The page renders from the server document; wait for the refetched truth.
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: '自动从对话中保存有用的事实' }).getAttribute('aria-checked')).toBe('false')
    })
    expect(screen.queryByRole('button', { name: '所有项目' })).toBeNull()
  })

  it('choosing 所有项目 PATCHes only memory.autoExtractScope', async () => {
    const { requests, queryClient } = renderPage()
    await waitSettingsLoaded(queryClient)
    fireEvent.click(screen.getByRole('button', { name: '所有项目' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ memory: { autoExtractScope: 'global' } }))
    })
  })
})

const PROVIDERS: Provider[] = [
  { id: 'p_openai', providerType: 'openai-compatible', name: 'OpenAI', hasApiKey: true },
]

const MODELS: Model[] = [
  { id: 'gpt-5', providerId: 'p_openai', label: 'GPT-5', contextWindow: 128000, maxOutput: 16384 },
  { id: 'o4-mini', providerId: 'p_openai', label: 'o4-mini', contextWindow: 128000, maxOutput: 16384 },
]

/** The group titles in DOM order: 默认模型, 默认沙箱, 记忆. */
function groupTitles(): string[] {
  return Array.from(document.querySelectorAll('[data-part="settings-group-title"]')).map(
    (node) => node.textContent ?? '',
  )
}

/**
 * R28 world: the settings document with a mutable `chat` group plus the
 * shared provider/model catalogs. PATCH deep-merges both groups so a
 * refetch reflects the saved truth (same discipline as the memory world).
 */
function renderChatSection(options: { models?: Model[]; chat?: Record<string, unknown> } = {}): {
  requests: RecordedRequest[]
  queryClient: QueryClient
} {
  const record: RecordedRequest[] = []
  const chat: Record<string, unknown> = { ...DOC.chat, ...options.chat }
  const memory: Record<string, unknown> = { ...DOC.memory }
  const models = options.models ?? MODELS
  const { api } = createFakeApi((request) => {
    record.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/providers') {
      return jsonResponse(200, { items: PROVIDERS, nextCursor: null })
    }
    if (request.method === 'GET' && pathname === '/api/v1/models') {
      return jsonResponse(200, { items: models, nextCursor: null })
    }
    if (request.method === 'PATCH' && pathname === '/api/v1/settings') {
      const body = JSON.parse(request.bodyText ?? '{}') as {
        chat?: Record<string, unknown>
        memory?: Record<string, unknown>
      }
      Object.assign(chat, body.chat ?? {})
      Object.assign(memory, body.memory ?? {})
    }
    return jsonResponse(200, { ...DOC, chat: { ...chat }, memory: { ...memory } })
  })
  const queryClient = new QueryClient()
  const withProviders = (ui: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ToastHost labels={{ close: '关闭' }}>
        <DialogHost>
          <PlatformProvider platform={createFakePlatform()}>
            <ApiProvider api={api}>{ui}</ApiProvider>
          </PlatformProvider>
        </DialogHost>
      </ToastHost>
    </QueryClientProvider>
  )
  renderWithProviders(withProviders(<ChatSettingsPage />))
  return { requests: record, queryClient }
}

/** Opens the default-model panel (card U-E: dialog, not the old radio menu); content renders in a portal afterwards. */
async function openModelMenu(): Promise<void> {
  await screen.findByRole('button', { name: '选择模型' })
  fireEvent.click(screen.getByRole('button', { name: '选择模型' }))
  await screen.findByRole('dialog')
}

/** The panel option row of one model id (card U-E). */
function optionOf(modelId: string): HTMLElement {
  return document.querySelector(`[data-part="model-picker-option"][data-model-id="${modelId}"]`) as HTMLElement
}

describe('ChatSettingsPage default model + sandbox (specs/web R28)', () => {
  it('renders 默认模型 and 默认沙箱 groups above 记忆 with the current sandbox pressed', async () => {
    const { queryClient } = renderChatSection()
    await waitSettingsLoaded(queryClient)
    expect(groupTitles()).toEqual(['默认模型', '默认沙箱', '记忆'])
    expect(screen.getByRole('button', { name: '工作区可写' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: '只读' }).getAttribute('aria-pressed')).toBe('false')
    // unset default renders the placeholder pill, not the chat header's 跟随默认
    expect(screen.queryByText('跟随默认')).toBeNull()
    expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('未设置')
  })

  it('picking a model PATCHes exactly chat.defaultModelId and shows it in the pill', async () => {
    const { requests } = renderChatSection()
    await openModelMenu()
    expect(document.querySelector('[data-part="model-picker-group"][data-provider="p_openai"]')).not.toBeNull()
    fireEvent.click(optionOf('gpt-5'))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ chat: { defaultModelId: 'gpt-5' } }))
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('GPT-5')
    })
  })

  // Card V-F (audit's 10th known gap): the 未设置 row clears the default —
  // its click PATCHes chat.defaultModelId: null (schema-nullable) instead of
  // pinning the default model's id.
  it('the 未设置 row PATCHes chat.defaultModelId null and the pill falls back (card V-F)', async () => {
    const { requests } = renderChatSection({ chat: { defaultModelId: 'gpt-5' } })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('GPT-5')
    })
    await openModelMenu()
    const follow = document.querySelector('[data-part="model-picker-follow"]')
    expect(follow).not.toBeNull()
    expect(follow?.textContent).toContain('未设置')
    fireEvent.click(follow?.querySelector('[data-part="model-picker-option"]') as HTMLElement)
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ chat: { defaultModelId: null } }))
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '选择模型' }).textContent).toContain('未设置')
    })
  })

  it('choosing 只读 PATCHes exactly chat.defaultSandbox', async () => {
    const { requests } = renderChatSection()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '只读' }).getAttribute('aria-pressed')).toBe('false')
    })
    fireEvent.click(screen.getByRole('button', { name: '只读' }))
    await waitFor(() => {
      const patches = requests.filter((r) => r.method === 'PATCH' && r.url.pathname === '/api/v1/settings')
      expect(patches).toHaveLength(1)
      expect(patches[0]!.bodyText).toBe(JSON.stringify({ chat: { defaultSandbox: 'read-only' } }))
    })
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '只读' }).getAttribute('aria-pressed')).toBe('true')
    })
  })

  it('with no models renders the empty hint and the provider link instead of the picker', async () => {
    const { requests } = renderChatSection({ models: [] })
    expect(await screen.findByText('还没有可用模型——请先添加提供商并同步模型。')).toBeTruthy()
    const link = screen.getByRole('link', { name: '前往模型提供商' })
    expect(link.getAttribute('href')).toBe('/settings/providers')
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull()
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(0)
  })
})
