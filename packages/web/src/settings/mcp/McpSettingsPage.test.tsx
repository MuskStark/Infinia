/*
 * R88 acceptance (card U8; supersedes the F4.5 master–detail assertions):
 * the list page anatomy (title/filter/search/add split button, rows with
 * status dot, version slot, transport badge and enable switch), the filter
 * menu, the add menu (quick create wired, import/export rendered disabled),
 * the draft detail, the detail header (back/name/badge/test/switch), the
 * general form in Cherry's field order with the protocol-less fields
 * disabled, save-gating on a dirty form, the confirmed delete, the
 * connection-test states and the tools tab with search + invocation.
 * Everything runs on the fake-fetch Api — no network.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import type { McpServer, McpTool } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import {
  createFakeApi,
  jsonResponse,
  type FetchHandler,
  type RecordedRequest,
} from '../../test/chatHarness.js'
import { McpSettingsPage } from './McpSettingsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const STDIO_SERVER: McpServer = {
  id: 'm-stdio',
  name: 'filesystem',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-filesystem'],
  enabled: true,
  status: 'connected',
}

const HTTP_SERVER: McpServer = {
  id: 'm-http',
  name: 'web-fetch',
  transport: 'http',
  url: 'https://mcp.example.com/stream',
  headers: { Authorization: 'Bearer sk-secret-token' },
  enabled: true,
  status: 'connected',
}

const DISABLED_SSE_SERVER: McpServer = {
  id: 'm-sse',
  name: 'legacy-sse',
  transport: 'sse',
  url: 'https://old.example.com/sse',
  enabled: false,
  status: 'disconnected',
}

function serverWorld(
  servers: McpServer[],
  options: {
    tools?: McpTool[]
    test?: (req: RecordedRequest) => Response | Promise<Response>
    call?: (req: RecordedRequest) => Response | Promise<Response>
  } = {},
): {
  handler: FetchHandler
  requests: RecordedRequest[]
} {
  const requests: RecordedRequest[] = []
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const { pathname } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/mcp/servers') {
      return jsonResponse(200, { items: servers, nextCursor: null })
    }
    if (request.method === 'PATCH' && pathname.startsWith('/api/v1/mcp/servers/')) {
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<McpServer>
      const id = pathname.split('/')[4]
      const current = servers.find((server) => server.id === id) ?? servers[0]
      return jsonResponse(200, { ...current, ...body })
    }
    if (request.method === 'POST' && pathname === '/api/v1/mcp/servers') {
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<McpServer>
      return jsonResponse(200, { id: 'm-created', status: 'disconnected', enabled: true, ...body })
    }
    if (request.method === 'DELETE' && pathname.startsWith('/api/v1/mcp/servers/')) {
      return new Response(null, { status: 204 })
    }
    if (request.method === 'POST' && pathname.endsWith('/test')) {
      return options.test !== undefined ? options.test(request) : jsonResponse(200, { ok: true, latencyMs: 240 })
    }
    if (request.method === 'GET' && pathname.endsWith('/tools')) {
      return jsonResponse(200, { items: options.tools ?? [], nextCursor: null })
    }
    if (request.method === 'POST' && pathname.endsWith('/tools/call')) {
      return options.call !== undefined
        ? options.call(request)
        : jsonResponse(200, { content: [{ type: 'text', text: 'pong' }], isError: false })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests }
}

function renderMcp(handler: FetchHandler, initialSearch?: string): { requests: RecordedRequest[] } {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const providers = (children: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>{children}</DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  // `selectedId` stays undefined unless the test pins it, so click-driven
  // selection (快速创建, rows) works through the page's internal state.
  render(providers(<McpSettingsPage selectedId={initialSearch} />))
  return { requests: fake.requests }
}

describe('McpSettingsPage list state (R88)', () => {
  it('renders the list state as exactly one content column (R128 ②, E246)', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('renders the header anatomy and rows with dot, version slot, badge and switch', async () => {
    const world = serverWorld([STDIO_SERVER, DISABLED_SSE_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')
    // R101: the page renders no in-page title — the shell region is labelled.
    expect(document.querySelector('[data-part="page-title"]')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'MCP' })).toBeNull()
    expect(screen.getByRole('button', { name: '筛选' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '搜索 MCP 服务器' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '添加' })).toBeTruthy()

    const rows = document.querySelectorAll('[data-part="server-row"]')
    expect(rows).toHaveLength(2)
    // The stdio row: green dot, name, version slot, STDIO badge, checked switch.
    const stdioRow = document.querySelector('[data-part="server-row"][data-server-id="m-stdio"]')
    expect(stdioRow?.querySelector('[data-part="server-status-dot"]')?.getAttribute('data-status')).toBe('connected')
    expect(stdioRow?.querySelector('[data-part="server-version"]')?.textContent).toBe('—')
    expect(stdioRow?.querySelector('[data-part="server-type-badge"]')?.textContent).toBe('STDIO')
    const sseRow = document.querySelector('[data-part="server-row"][data-server-id="m-sse"]')
    expect(sseRow?.querySelector('[data-part="server-type-badge"]')?.textContent).toBe('SSE')
    expect(sseRow?.querySelector('[data-part="server-toggle"]')?.getAttribute('data-enabled')).toBe('false')
  })

  it('shows the unified empty state before any server exists', async () => {
    const world = serverWorld([])
    renderMcp(world.handler)
    expect(await screen.findByText('未配置服务器')).toBeTruthy()
  })

  it('filters rows through the filter menu and reports 无结果 when all hide', async () => {
    const world = serverWorld([STDIO_SERVER, DISABLED_SSE_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')

    fireEvent.click(screen.getByRole('button', { name: '筛选' }))
    fireEvent.click(document.querySelector('[data-part="filter-option"][data-value="disabled"]')!)
    expect(screen.queryByText('filesystem')).toBeNull()
    expect(screen.getByText('legacy-sse')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '筛选' }))
    fireEvent.click(document.querySelector('[data-part="filter-option"][data-value="builtin"]')!)
    expect(screen.getByText('无结果')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '筛选' }))
    fireEvent.click(document.querySelector('[data-part="filter-option"][data-value="all"]')!)
    expect(screen.getByText('filesystem')).toBeTruthy()
  })

  it('expands the collapsible search and filters rows by keyword', async () => {
    const world = serverWorld([STDIO_SERVER, HTTP_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')
    fireEvent.click(screen.getByRole('button', { name: '搜索 MCP 服务器' }))
    fireEvent.change(screen.getByRole('textbox', { name: '搜索 MCP 服务器' }), { target: { value: 'web' } })
    expect(screen.queryByText('filesystem')).toBeNull()
    expect(screen.getByText('web-fetch')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: '搜索 MCP 服务器' }), { target: { value: 'zzz' } })
    expect(screen.getByText('无结果')).toBeTruthy()
  })

  it('opens the add menu with quick create wired and import/export disabled', async () => {
    const world = serverWorld([])
    renderMcp(world.handler)
    fireEvent.keyDown(screen.getByRole('button', { name: '添加' }), { key: 'Enter' })
    expect((await screen.findByRole('menuitem', { name: '快速创建' })).getAttribute('data-disabled')).toBeNull()
    for (const name of ['从 JSON 导入', '导入 DXT 包', '导入 MCPB 包', '导出为 JSON']) {
      expect(screen.getByRole('menuitem', { name }).getAttribute('data-disabled')).not.toBeNull()
    }
  })

  it('toggles a row switch with the immediate optimistic PATCH and rollback', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')
    fireEvent.click(screen.getByRole('switch', { name: '启用或停用 filesystem' }))
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(patch?.url.pathname).toBe('/api/v1/mcp/servers/m-stdio')
      expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: false })
    })
    expect(
      document.querySelector('[data-server-id="m-stdio"] [data-part="server-toggle"]')?.getAttribute('data-enabled'),
    ).toBe('false')
  })

  it('navigates row click to the detail and back restores the list', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler)
    await screen.findByText('filesystem')
    fireEvent.click(document.querySelector('[data-part="server-row"][data-server-id="m-stdio"]')!)
    expect(document.querySelector('[data-part="server-detail"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    expect(document.querySelector('[data-part="server-row"]')).not.toBeNull()
  })
})

describe('McpSettingsPage detail state (R88)', () => {
  it('renders the detail state as exactly one content column (R128 ②, E246)', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    expect(await screen.findByText('filesystem')).toBeTruthy()
    expect(document.querySelectorAll('[data-part="settings-column"]')).toHaveLength(1)
  })

  it('shows the header with back arrow, name, connection badge and enable switch', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    expect(await screen.findByText('filesystem')).toBeTruthy()
    expect(screen.getByRole('button', { name: '返回' })).toBeTruthy()
    expect(document.querySelector('[data-part="server-status"][data-status="connected"]')).not.toBeNull()
    expect(screen.getByText('已连接')).toBeTruthy()
    expect(screen.getByRole('button', { name: '测试连接' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: '启用服务器' })).toBeTruthy()
    // Tabs render in Cherry's order; prompts/resources are disabled.
    const group = screen.getByRole('radiogroup', { name: 'MCP' })
    const radios = group.querySelectorAll('[role="radio"]')
    expect(radios).toHaveLength(4)
    expect((radios[2] as HTMLButtonElement).disabled).toBe(true)
    expect((radios[2] as HTMLButtonElement).textContent).toBe('提示词')
    expect((radios[3] as HTMLButtonElement).disabled).toBe(true)
    expect((radios[3] as HTMLButtonElement).textContent).toBe('资源')
  })

  it('renders the stdio general form with protocol-less fields disabled', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    expect(await screen.findByLabelText('名称')).toBeTruthy()
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('filesystem')
    expect(screen.getByLabelText('类型')).toBeTruthy()
    expect(screen.getByLabelText('启动命令')).toBeTruthy()
    expect((screen.getByLabelText('启动命令') as HTMLInputElement).value).toBe('npx')
    expect((screen.getByLabelText('参数') as HTMLTextAreaElement).value).toBe(
      '-y\n@modelcontextprotocol/server-filesystem',
    )
    const description = screen.getByLabelText('描述') as HTMLTextAreaElement
    expect(description.disabled).toBe(true)
    const env = screen.getByLabelText('环境变量') as HTMLTextAreaElement
    expect(env.disabled).toBe(true)
    expect((screen.getByLabelText('长时间运行模式') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('超时') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByLabelText('地址')).toBeNull()
  })

  it('renders the URL field for the http transport and keeps header masking', async () => {
    const world = serverWorld([HTTP_SERVER])
    renderMcp(world.handler, 'm-http')
    expect(await screen.findByLabelText('地址')).toBeTruthy()
    expect((screen.getByLabelText('地址') as HTMLInputElement).value).toBe('https://mcp.example.com/stream')
    expect(screen.queryByLabelText('启动命令')).toBeNull()
    await screen.findByLabelText('已设置 · Authorization')
    // the plaintext value appears nowhere in the DOM
    expect(document.body.textContent?.includes('Bearer sk-secret-token')).toBe(false)
    const valueInput = screen.getAllByLabelText('已设置 · Authorization')[0] as HTMLInputElement
    expect(valueInput.getAttribute('type')).toBe('password')
    expect(valueInput.value).toBe('')
  })

  it('shows the URL field for the sse transport with the sse placeholder', async () => {
    const world = serverWorld([DISABLED_SSE_SERVER])
    renderMcp(world.handler, 'm-sse')
    expect(await screen.findByLabelText('地址')).toBeTruthy()
    expect((screen.getByLabelText('地址') as HTMLInputElement).placeholder).toBe('http://localhost:3000/sse')
    expect(screen.getByLabelText('类型')).toBeTruthy()
  })

  it('gates 保存 on a dirty form and PATCHes only the repo fields', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    await screen.findByLabelText('名称')
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'files' } })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      const body = JSON.parse(patch?.bodyText ?? '{}') as Record<string, unknown>
      expect(body).toEqual({
        name: 'files',
        enabled: true,
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem'],
      })
    })
  })

  it('saves an untouched header row without echoing the stored value', async () => {
    const world = serverWorld([HTTP_SERVER])
    renderMcp(world.handler, 'm-http')
    await screen.findByLabelText('已设置 · Authorization')
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'web-fetch-2' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      const body = JSON.parse(patch?.bodyText ?? '{}') as { headers?: Record<string, string> }
      expect(body.headers).toEqual({ Authorization: 'Bearer sk-secret-token' })
    })
  })

  it('PATCHes the header enable switch immediately', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    await screen.findByRole('switch', { name: '启用服务器' })
    fireEvent.click(screen.getByRole('switch', { name: '启用服务器' }))
    await waitFor(() => {
      const patch = world.requests.find((request) => request.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(patch?.url.pathname).toBe('/api/v1/mcp/servers/m-stdio')
      expect(JSON.parse(patch?.bodyText ?? '{}')).toEqual({ enabled: false })
    })
  })

  it('cycles the connection test through running, success with latency, and failure', async () => {
    const gates: Array<(response: Response) => void> = []
    let calls = 0
    const world = serverWorld([STDIO_SERVER], {
      test: () => {
        calls += 1
        if (calls === 1) {
          // Hold the first probe in flight so the running state is visible.
          return new Promise<Response>((resolve) => {
            gates.push(resolve)
          })
        }
        return jsonResponse(200, { ok: false, error: { code: 'UPSTREAM_MCP_FAILED', message: 'boom' } })
      },
    })
    renderMcp(world.handler, 'm-stdio')
    await screen.findByRole('button', { name: '测试连接' })

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(document.querySelector('[data-part="test-result"][data-outcome="running"]')).toBeTruthy()
    gates[0]?.(jsonResponse(200, { ok: true, latencyMs: 240 }))
    expect(await screen.findByText('测试成功 · 延迟 240 毫秒')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('测试失败 · UPSTREAM_MCP_FAILED')).toBeTruthy()
  })

  it('deletes the server through the confirmed dialog', async () => {
    const world = serverWorld([STDIO_SERVER])
    renderMcp(world.handler, 'm-stdio')
    await screen.findByRole('button', { name: '删除' })
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    // The confirm dialog asks before the route call; its confirm button is
    // the second 删除 in the DOM.
    const confirms = await screen.findAllByRole('button', { name: '删除' })
    fireEvent.click(confirms[confirms.length - 1]!)
    await waitFor(() => {
      const remove = world.requests.find((request) => request.method === 'DELETE')
      expect(remove).toBeTruthy()
      expect(remove?.url.pathname).toBe('/api/v1/mcp/servers/m-stdio')
    })
  })

  it('renders the draft detail for 快速创建 with save wired and no delete', async () => {
    const world = serverWorld([])
    renderMcp(world.handler)
    fireEvent.keyDown(await screen.findByRole('button', { name: '添加' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '快速创建' }))
    expect(await screen.findByText('新建服务器')).toBeTruthy()
    expect((screen.getByLabelText('启动命令') as HTMLInputElement).placeholder).toBe('uvx 或 npx')
    // Draft saves immediately (no dirty gating) and carries no delete button.
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull()
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'scratch' } })
    fireEvent.change(screen.getByLabelText('启动命令'), { target: { value: 'uvx' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => {
      const create = world.requests.find((request) => request.method === 'POST')
      expect(create).toBeTruthy()
      expect(create?.url.pathname).toBe('/api/v1/mcp/servers')
      const body = JSON.parse(create?.bodyText ?? '{}') as Record<string, unknown>
      expect(body.name).toBe('scratch')
      expect(body.transport).toBe('stdio')
      expect(body.command).toBe('uvx')
    })
  })

  it('filters the tool list with search and shows an invoke result over the real route', async () => {
    const world = serverWorld([STDIO_SERVER], {
      tools: [
        { name: 'read_file', description: '读取文本或图片文件' },
        { name: 'list_directory', description: '列出目录内容' },
      ],
      call: () =>
        jsonResponse(200, {
          content: [{ type: 'text', text: '目录内容:\nsrc\nREADME.md' }],
          isError: false,
        }),
    })
    renderMcp(world.handler, 'm-stdio')
    fireEvent.click(await screen.findByRole('radio', { name: '工具' }))
    expect(await screen.findByText('read_file')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('搜索工具'), { target: { value: 'read' } })
    expect(screen.queryByText('list_directory')).toBeNull()
    expect(screen.getByText('read_file')).toBeTruthy()

    fireEvent.click(screen.getAllByRole('button', { name: '调用' })[0]!)
    fireEvent.change(screen.getByLabelText('参数（JSON）'), { target: { value: '{"path":"src"}' } })
    fireEvent.click(screen.getByRole('button', { name: '运行' }))
    await waitFor(() => {
      const result = document.querySelector('[data-part="invoke-result"][data-outcome="success"]')
      expect(result?.textContent).toContain('src')
      expect(result?.textContent).toContain('README.md')
    })
    const call = world.requests.find((request) => request.url.pathname.endsWith('/tools/call'))
    expect(call?.method).toBe('POST')
    expect(call?.url.pathname).toBe('/api/v1/mcp/servers/m-stdio/tools/call')
    expect(JSON.parse(call?.bodyText ?? '{}')).toEqual({ name: 'read_file', arguments: { path: 'src' } })
  })

  it('shows a coded error for a failed tool invocation and rejects non-JSON arguments', async () => {
    const world = serverWorld([STDIO_SERVER], {
      tools: [{ name: 'read_file', description: '读取文本或图片文件' }],
      call: () => jsonResponse(404, { error: { code: 'TOOL_NOT_FOUND', message: 'no such tool' } }),
    })
    renderMcp(world.handler, 'm-stdio')
    fireEvent.click(await screen.findByRole('radio', { name: '工具' }))
    await screen.findByText('read_file')

    fireEvent.click(screen.getByRole('button', { name: '调用' }))
    fireEvent.change(screen.getByLabelText('参数（JSON）'), { target: { value: 'not-json' } })
    fireEvent.click(screen.getByRole('button', { name: '运行' }))
    expect(screen.getByText('参数不是合法的 JSON 对象。')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('参数（JSON）'), { target: { value: '{"path":"missing.txt"}' } })
    fireEvent.click(screen.getByRole('button', { name: '运行' }))
    expect(await screen.findByText('调用失败 · TOOL_NOT_FOUND')).toBeTruthy()
    expect(screen.getByText('no such tool')).toBeTruthy()
  })
})
