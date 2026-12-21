// Card U21 acceptance, E239 as amended (specs/web R124 ②–⑤): the /tools page
// is a Cherry-style master-detail — a 56px head (title, pill search, manage
// link), a 272px rail of one row per (serverId, resourceUri) App, and a stage
// mounting the picked App's card (one at a time, auto-select on load). The
// page is mounted under the real provider stack with a hand-made fake Api;
// the server/tool/readResource shapes mirror the LauncherCards tests. A
// minimal memory router carries the manage link's /settings/$section route.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { McpResourceReadResult, McpServerList } from '@infinia/v2-protocol'
import type { Api } from '@infinia/v2-client'

import { ApiProvider } from '../chat/session/api.js'
import { postFromFrame } from '../chat/mcp-apps/AppCardTestSupport.js'
import { initI18n } from '../i18n/index.js'
import { PlatformProvider } from '../platform/PlatformProvider.js'
import { createFakePlatform } from '../test/fakePlatform.js'
import { stageMaxHeightOf, ToolsPage } from './ToolsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

let queryClient: QueryClient

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

/**
 * The E239 world: excel (built-in, enabled) binds analyze+browse to one App
 * plus an unbound tool, files (stdio, enabled) binds one App, off binds an
 * App but is disabled — disabled servers must not produce rows.
 */
function toolsApi(): Api {
  return {
    mcp: {
      listMcpServers: vi.fn(async (): Promise<McpServerList> => ({
        items: [
          { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          { id: 'm_files', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'connected' },
          { id: 'm_off', name: 'off', transport: 'stdio', command: 'npx', enabled: false, status: 'disconnected' },
        ],
        nextCursor: null,
      })),
      listMcpTools: vi.fn(async (id: string) => ({
        items:
          id === 'excel'
            ? [
                { name: 'analyze', description: 'analyze', ui: { resourceUri: 'ui://excel/splitter' } },
                { name: 'browse', description: 'browse', ui: { resourceUri: 'ui://excel/splitter' } },
                { name: 'plain', description: 'no ui' },
              ]
            : id === 'm_files'
              ? [{ name: 'view', description: 'view', ui: { resourceUri: 'ui://files/view' } }]
              : [{ name: 'bound', description: 'bound but disabled', ui: { resourceUri: 'ui://off/panel' } }],
        nextCursor: null,
      })),
      readResource: vi.fn(async (_serverId: string, uri: string): Promise<McpResourceReadResult> => ({
        uri,
        mimeType: 'text/html;profile=mcp-app',
        text: '<html><head></head><body>form</body></html>',
        meta: {},
      })),
    },
  } as unknown as Api
}

function SettingsStub(): ReactNode {
  return <div data-testid="settings-stub" />
}

/** Renders the page at /tools inside a minimal memory router (Link needs one). */
function renderToolsPage(api: Api): ReturnType<typeof render> {
  const rootRoute = createRootRoute()
  const toolsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/tools',
    component: ToolsPage,
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/settings/$section',
    component: SettingsStub,
  })
  rootRoute.addChildren([toolsRoute, settingsRoute])
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/tools'] }),
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={api}>
        <PlatformProvider platform={createFakePlatform()}>
          <RouterProvider router={router} />
        </PlatformProvider>
      </ApiProvider>
    </QueryClientProvider>,
  )
}

/** A gate that holds the servers listing in flight until the test releases it. */
function deferredServerList(): { promise: Promise<McpServerList>; resolve: (value: McpServerList) => void } {
  let resolve!: (value: McpServerList) => void
  const promise = new Promise<McpServerList>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const rows = (container: HTMLElement): NodeListOf<HTMLButtonElement> =>
  container.querySelectorAll('[data-part="tool-row"]')

describe('ToolsPage (R124/E239)', () => {
  it('① the head has the title, the pill search and a manage link to /settings/mcp', async () => {
    renderToolsPage(toolsApi())
    // The memory router mounts asynchronously — wait for the page first.
    await waitFor(() => expect(screen.getByRole('heading', { name: '工具' })).toBeTruthy())
    expect(screen.getByPlaceholderText('搜索工具')).toBeTruthy()
    const manage = screen.getByRole('link', { name: '管理 MCP' })
    expect(manage.getAttribute('href')).toContain('/settings/mcp')
  })

  it('② the rail lists exactly two rows with sublines, the builtin tag, the caption, and auto-selects the first with its iframe', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    expect(screen.getByText('可用工具 · 2')).toBeTruthy()
    const [excel, files] = Array.from(rows(container))
    expect(excel?.getAttribute('data-server-id')).toBe('excel')
    expect(excel?.getAttribute('data-resource-uri')).toBe('ui://excel/splitter')
    expect(excel?.textContent).toContain('Excel 拆分')
    expect(excel?.textContent).toContain('内置 · 3 个工具')
    expect(within(excel as HTMLElement).getByText('内置')).toBeTruthy()
    expect(excel?.getAttribute('aria-selected')).toBe('true')
    expect(files?.getAttribute('data-server-id')).toBe('m_files')
    expect(files?.getAttribute('data-resource-uri')).toBe('ui://files/view')
    expect(files?.textContent).toContain('files · stdio')
    expect(within(files as HTMLElement).queryByText('内置')).toBeNull()
    expect(files?.getAttribute('aria-selected')).toBe('false')
    expect(container.querySelector('[data-server-id="m_off"]')).toBeNull()
    // The auto-selected card mounts its iframe once the resource read settles.
    const frame = await waitFor(() => {
      const node = container.querySelector('[data-part="mcp-app-frame"]')
      expect(node).not.toBeNull()
      return node
    })
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts allow-forms')
    expect(container.querySelectorAll('[data-part="mcp-app-frame"]')).toHaveLength(1)
    // The card names the built-in splitter like the rail and the「＋」menu do, not "Excel Splitter".
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-server"]')?.textContent).toBe('Excel 拆分'))
  })

  // specs/qrsync R17: on the tools page the App card's height ceiling is the
  // stage — a card that reports a tall size grows past the chat's 640 cap.
  it('②b the stage card grows past the chat 640 cap up to the stage height', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    const frame = await waitFor(() => {
      const node = container.querySelector<HTMLIFrameElement>('[data-part="mcp-app-frame"]')
      expect(node).not.toBeNull()
      return node as HTMLIFrameElement
    })
    await postFromFrame(frame.contentWindow, { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
    await postFromFrame(frame.contentWindow, {
      jsonrpc: '2.0',
      method: 'ui/notifications/size-changed',
      params: { height: 2000 },
    })
    const expected = `${stageMaxHeightOf(window.innerHeight)}px`
    expect(expected).not.toBe('640px')
    await waitFor(() => expect(frame.style.height).toBe(expected))
  })

  it('③ typing FILES keeps only the files row and clears the filtered-out selection', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    fireEvent.change(screen.getByPlaceholderText('搜索工具'), { target: { value: 'FILES' } })
    await waitFor(() => expect(rows(container)).toHaveLength(1))
    expect(rows(container)[0]?.getAttribute('data-server-id')).toBe('m_files')
    expect(screen.getByText('可用工具 · 1')).toBeTruthy()
    expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull()
    expect(container.querySelector('[data-part="tools-placeholder"]')).not.toBeNull()
  })

  it('④ typing zzz matches nothing — no rows, only the no-match line and a zero caption', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    fireEvent.change(screen.getByPlaceholderText('搜索工具'), { target: { value: 'zzz' } })
    await waitFor(() => expect(rows(container)).toHaveLength(0))
    expect(screen.getByText('没有匹配的工具')).toBeTruthy()
    expect(screen.getByText('可用工具 · 0')).toBeTruthy()
    expect(container.querySelector('[data-part="tools-placeholder"]')).not.toBeNull()
  })

  it('⑤ clicking「files」switches — exactly one iframe stays, owned by the files server', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    fireEvent.click(container.querySelector('[data-resource-uri="ui://files/view"]') as HTMLElement)
    await waitFor(() =>
      expect(container.querySelector('[data-part="mcp-app-server"]')?.textContent).toBe('files'),
    )
    await waitFor(() => expect(container.querySelectorAll('[data-part="mcp-app-frame"]')).toHaveLength(1))
    expect(container.querySelector('[data-resource-uri="ui://files/view"]')?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('[data-resource-uri="ui://excel/splitter"]')?.getAttribute('aria-selected')).toBe('false')
  })

  it('⑥ closing the card clears the selection — no iframe, the placeholder shows', async () => {
    const { container } = renderToolsPage(toolsApi())
    await waitFor(() => expect(rows(container)).toHaveLength(2))
    fireEvent.click(container.querySelector('[data-resource-uri="ui://files/view"]') as HTMLElement)
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull())
    const wrapper = container.querySelector('[data-part="tool-app"]')
    expect(wrapper).not.toBeNull()
    fireEvent.click(within(wrapper as HTMLElement).getByRole('button', { name: '关闭' }))
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-frame"]')).toBeNull())
    expect(screen.getByText('从左侧选择一个工具')).toBeTruthy()
    expect(container.querySelector('[data-resource-uri="ui://files/view"]')?.getAttribute('aria-selected')).toBe('false')
  })

  it('⑦ the loading line shows alone while a listing is in flight', async () => {
    const gate = deferredServerList()
    const api = {
      mcp: {
        listMcpServers: vi.fn(() => gate.promise),
        listMcpTools: vi.fn(async () => ({ items: [], nextCursor: null })),
        readResource: vi.fn(async (_serverId: string, uri: string): Promise<McpResourceReadResult> => ({
          uri,
          mimeType: 'text/html;profile=mcp-app',
          text: '',
          meta: {},
        })),
      },
    } as unknown as Api
    const { container } = renderToolsPage(api)
    const probe = () => container.querySelector('[data-part="tools-loading"]')
    await waitFor(() => expect(probe()).not.toBeNull())
    expect(rows(container)).toHaveLength(0)
    expect(container.querySelector('[data-part="tools-empty"]')).toBeNull()
    expect(container.querySelector('[data-part="tools-count"]')).toBeNull()
    gate.resolve({ items: [], nextCursor: null })
    await waitFor(() => expect(container.querySelector('[data-part="tools-empty"]')).not.toBeNull())
    expect(probe()).toBeNull()
  })

  it('⑧ no enabled server binds a tool ui — only the empty line, and no search box', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async (): Promise<McpServerList> => ({
          items: [{ id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' }],
          nextCursor: null,
        })),
        listMcpTools: vi.fn(async () => ({
          items: [{ name: 'plain', description: 'no ui' }],
          nextCursor: null,
        })),
        readResource: vi.fn(async (_serverId: string, uri: string): Promise<McpResourceReadResult> => ({
          uri,
          mimeType: 'text/html;profile=mcp-app',
          text: '',
          meta: {},
        })),
      },
    } as unknown as Api
    const { container } = renderToolsPage(api)
    await waitFor(() => expect(container.querySelector('[data-part="tools-empty"]')).not.toBeNull())
    expect(rows(container)).toHaveLength(0)
    expect(container.querySelector('[data-part="tools-loading"]')).toBeNull()
    expect(screen.getByText('暂无可用的工具')).toBeTruthy()
    expect(container.querySelector('[data-part="tools-search"]')).toBeNull()
  })

  // R124 ③④〔2026-12-12 修订 · 卡 R9.7 / 用户缺陷「工具界面点击后要加载很久才能出现可用工具」〕:
  // the list is never held back by one server. Measured on the real host —
  // a server that could not connect kept the page on「正在加载…」for ~20s
  // while the built-in App had answered in 3ms.
  it('⑨ one server\'s listing hangs — the other server\'s App shows at once and is the one selected', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async (): Promise<McpServerList> => ({
          items: [
            { id: 'm_files', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'connected' },
            { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          ],
          nextCursor: null,
        })),
        listMcpTools: vi.fn(
          async (id: string) =>
            id === 'excel'
              ? { items: [{ name: 'browse', description: 'browse', ui: { resourceUri: 'ui://excel/splitter' } }], nextCursor: null }
              : new Promise<never>(() => {}),
        ),
        readResource: vi.fn(async (_serverId: string, uri: string): Promise<McpResourceReadResult> => ({
          uri,
          mimeType: 'text/html;profile=mcp-app',
          text: '',
          meta: {},
        })),
      },
    } as unknown as Api
    const { container } = renderToolsPage(api)
    await waitFor(() => expect(rows(container)).toHaveLength(1))
    expect(rows(container)[0]?.getAttribute('data-server-id')).toBe('excel')
    expect(rows(container)[0]?.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('可用工具 · 1')).toBeTruthy()
    expect(container.querySelector('[data-part="tools-loading"]')).toBeNull()
    expect(container.querySelector('[data-part="tools-unlisted"]')).toBeNull()
    await waitFor(() => expect(container.querySelector('[data-part="mcp-app-frame"]')).not.toBeNull())
  })

  it('⑩ a failed listing costs its server its row and leaves one muted note under the list', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async (): Promise<McpServerList> => ({
          items: [
            { id: 'm_files', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'failed' },
            { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'connected' },
          ],
          nextCursor: null,
        })),
        listMcpTools: vi.fn(async (id: string) => {
          if (id === 'm_files') throw new Error('UPSTREAM_MCP_FAILED')
          return { items: [{ name: 'browse', description: 'browse', ui: { resourceUri: 'ui://excel/splitter' } }], nextCursor: null }
        }),
        readResource: vi.fn(async (_serverId: string, uri: string): Promise<McpResourceReadResult> => ({
          uri,
          mimeType: 'text/html;profile=mcp-app',
          text: '',
          meta: {},
        })),
      },
    } as unknown as Api
    const { container } = renderToolsPage(api)
    await waitFor(() => expect(container.querySelector('[data-part="tools-unlisted"]')).not.toBeNull())
    expect(rows(container)).toHaveLength(1)
    expect(rows(container)[0]?.getAttribute('data-server-id')).toBe('excel')
    expect(container.querySelector('[data-part="tools-unlisted"]')?.textContent).toBe('有 1 台服务器的工具未能列出')
    expect(container.querySelector('[data-part="tools-unlisted"]')?.getAttribute('title')).toBe('files')
    expect(container.querySelector('[data-part="tools-loading"]')).toBeNull()
    expect(container.querySelector('[data-part="tools-empty"]')).toBeNull()
  })

  it('⑪ every listing fails — the empty line plus the note, and no search box', async () => {
    const api = {
      mcp: {
        listMcpServers: vi.fn(async (): Promise<McpServerList> => ({
          items: [
            { id: 'm_files', name: 'files', transport: 'stdio', command: 'npx', enabled: true, status: 'failed' },
            { id: 'excel', name: 'excel', transport: 'builtin', enabled: true, status: 'failed' },
          ],
          nextCursor: null,
        })),
        listMcpTools: vi.fn(async () => {
          throw new Error('UPSTREAM_MCP_FAILED')
        }),
        readResource: vi.fn(),
      },
    } as unknown as Api
    const { container } = renderToolsPage(api)
    await waitFor(() => expect(container.querySelector('[data-part="tools-empty"]')).not.toBeNull())
    expect(rows(container)).toHaveLength(0)
    expect(container.querySelector('[data-part="tools-loading"]')).toBeNull()
    expect(container.querySelector('[data-part="tools-unlisted"]')?.textContent).toBe('有 2 台服务器的工具未能列出')
    expect(container.querySelector('[data-part="tools-search"]')).toBeNull()
  })
})
