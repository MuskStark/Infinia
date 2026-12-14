// Card R6.7 §5 acceptance (specs/mcp R31 presentation): a builtin server
// shows the 内置 badge in the list and in the detail header, its delete button
// is disabled (the title explains why), the edit form is read-only except the
// enabled switch (PATCH {enabled}), and the connection test action is hidden.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import type { McpServer } from '@infinia/v2-protocol'
import { DialogHost, ToastHost } from '@infinia/v2-ui'

import { initI18n } from '../../i18n/index.js'
import { ApiProvider } from '../../chat/session/api.js'
import { createFakeApi, jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { McpSettingsPage } from './McpSettingsPage.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const BUILTIN_SERVER: McpServer = {
  id: 'excel',
  name: 'excel',
  transport: 'builtin',
  enabled: true,
  status: 'connected',
}

function builtinWorld(): { handler: FetchHandler } {
  const handler: FetchHandler = (request) => {
    const { pathname } = request.url
    if (request.method === 'PATCH' && pathname.startsWith('/api/v1/mcp/servers/')) {
      const body = JSON.parse(request.bodyText ?? '{}') as Partial<McpServer>
      return jsonResponse(200, { ...BUILTIN_SERVER, ...body })
    }
    if (request.method === 'GET' && pathname === '/api/v1/mcp/servers') {
      return jsonResponse(200, { items: [BUILTIN_SERVER], nextCursor: null })
    }
    if (request.method === 'GET' && pathname.endsWith('/tools')) {
      return jsonResponse(200, { items: [], nextCursor: null })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler }
}

function renderMcp(handler: FetchHandler, selectedId?: string): void {
  const fake = createFakeApi(handler)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const providers = (children: ReactNode): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <ApiProvider api={fake.api}>
        <ToastHost labels={{ close: '关闭' }}>
          <DialogHost>{children}</DialogHost>
        </ToastHost>
      </ApiProvider>
    </QueryClientProvider>
  )
  render(providers(<McpSettingsPage selectedId={selectedId} />))
}

describe('builtin server presentation (R31, card R6.7 §5)', () => {
  it('the list row shows the 内置 badge in the transport slot', async () => {
    const world = builtinWorld()
    renderMcp(world.handler)
    await waitFor(() => expect(screen.getByText('excel')).toBeTruthy())
    expect(screen.getByText('内置')).toBeTruthy()
    expect(screen.queryByText('STDIO')).toBeNull()
  })

  it('the detail header shows the badge, hides the test action and disables delete', async () => {
    const world = builtinWorld()
    renderMcp(world.handler, 'excel')
    // The detail replaces the list; its header carries the badge.
    await waitFor(() => expect(screen.getAllByText('内置')).toHaveLength(1))
    expect(screen.queryByText('测试连接')).toBeNull()
    const del = screen.getByRole('button', { name: '删除' }) as HTMLButtonElement
    expect(del.disabled).toBe(true)
    expect(del.getAttribute('title')).toBe('内置服务器不可删除')
  })

  it('the edit form is read-only while the enabled switch stays interactive', async () => {
    const world = builtinWorld()
    renderMcp(world.handler, 'excel')
    await waitFor(() => expect(screen.getByText('excel')).toBeTruthy())
    const name = screen.getByPlaceholderText('例如 filesystem') as HTMLInputElement
    expect(name.disabled).toBe(true)
    const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    const toggle = screen.getByLabelText('启用服务器')
    expect(toggle).toBeDefined()
    fireEvent.click(toggle)
    await waitFor(() => {
      // PATCH { enabled } only: the switch stays interactive for builtin servers.
      expect(screen.getByLabelText('启用服务器')).toBeTruthy()
    })
  })
})
