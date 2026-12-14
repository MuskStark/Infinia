/*
 * SessionMenu acceptance (card F2.14; card U12 / R104 added the 新对话
 * entry): the five entries each do their job — new conversation runs the
 * injected reuse-or-create action (and the item hides when no action is
 * provided), rename PATCHes the new title, copy hands the bound workspace
 * root path to the injected copyText (and stays disabled while unbound),
 * export hands the server markdown to the injected downloadText (falling
 * back to the local view on failure), clear asks behind a danger
 * confirmation where cancelling sends nothing and confirming calls the
 * clear route. Failures surface as error toasts.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { initialView, type SessionView } from '@infinia/v2-client'
import type { Session } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import type { FetchHandler, RecordedRequest } from '../../test/chatHarness.js'
import { jsonResponse, noContentResponse } from '../../test/chatHarness.js'
import { installMenuDomStubs, renderWithHeaderProviders } from '../header/harness.js'
import { SessionMenu } from './SessionMenu.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  cleanup()
})

const SESSION: Session = {
  id: 's_1',
  title: '重构登录页',
  model: null,
  sandbox: 'read-only',
  approvalPolicy: 'on-request',
  pinned: false,
  archived: false,
  status: 'idle',
  createdAt: '2026-06-01T08:00:00.000Z',
  updatedAt: '2026-06-01T08:00:00.000Z',
  // specs/projects R3 (card P1): the fixture session carries no project.
  projectId: null,
}

const VIEW: SessionView = {
  ...initialView,
  timeline: [{ kind: 'user-message', turnId: 't_1', text: '帮我把登录页拆成组件', attachments: [] }],
}

function sessionPayload(session: Session): unknown {
  return { ...session }
}

/** GET /workspace is bound by default; test routes win, the rest 404s. */
function withRoutes(routes: Array<(request: RecordedRequest) => Response | undefined>): FetchHandler {
  return (request) => {
    for (const route of routes) {
      const response = route(request)
      if (response !== undefined) return response
    }
    if (request.method === 'GET' && request.url.pathname === '/api/v1/workspace') {
      return jsonResponse(200, { rootPath: '/demo/ws', name: 'ws' })
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
}

interface SetupOptions {
  handler?: FetchHandler
  session?: Session
  view?: SessionView
  onNewSession?: () => void
}

function setup(options: SetupOptions = {}): {
  copyText: ReturnType<typeof vi.fn>
  downloadText: ReturnType<typeof vi.fn>
  onChanged: ReturnType<typeof vi.fn>
} {
  const copyText = vi.fn(() => Promise.resolve())
  const downloadText = vi.fn()
  const onChanged = vi.fn()
  renderWithHeaderProviders(
    <SessionMenu
      session={options.session ?? SESSION}
      view={options.view ?? VIEW}
      {...(options.onNewSession === undefined ? {} : { onNewSession: options.onNewSession })}
      copyText={copyText}
      downloadText={downloadText}
      onChanged={onChanged}
    />,
    options.handler ?? withRoutes([]),
  )
  return { copyText, downloadText, onChanged }
}

async function openMenu(): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: '会话菜单' }), { key: 'Enter' })
  await screen.findByRole('menu')
}

function requestsOf(list: readonly RecordedRequest[], method: string, pathname: string): RecordedRequest[] {
  return list.filter((request) => request.method === method && request.url.pathname === pathname)
}

describe('SessionMenu', () => {
  it('runs the injected new-session action from the 新对话 item (R104)', async () => {
    const onNewSession = vi.fn()
    setup({ onNewSession })
    await openMenu()
    const item = screen.getByRole('menuitem', { name: '新对话' })
    expect(item.getAttribute('data-part')).toBe('menu-new-session')
    fireEvent.click(item)
    expect(onNewSession).toHaveBeenCalledTimes(1)
  })

  it('renders no 新对话 item when no action is provided (bare previews)', async () => {
    setup()
    await openMenu()
    expect(screen.queryByRole('menuitem', { name: '新对话' })).toBeNull()
  })

  it('renames through PATCH /sessions/:id with the new title', async () => {
    const handler = vi.fn(withRoutes([
      (request) =>
        request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1'
          ? jsonResponse(200, sessionPayload({ ...SESSION, title: '新标题' }))
          : undefined,
    ]))
    const { onChanged } = setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '重命名会话' })
    expect(input.getAttribute('value')).toBe('重构登录页')
    fireEvent.change(input, { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    await waitFor(() => {
      const patches = requestsOf(handler.mock.calls.map((call) => call[0] as RecordedRequest), 'PATCH', '/api/v1/sessions/s_1')
      expect(patches).toHaveLength(1)
      const patch = patches[0]
      expect(patch === undefined ? '{}' : patch.bodyText).toBe(JSON.stringify({ title: '新标题' }))
    })
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('toasts when the rename request fails', async () => {
    const handler = vi.fn(withRoutes([
      (request) =>
        request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_1'
          ? jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
          : undefined,
    ]))
    setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '重命名' }))
    fireEvent.change(await screen.findByRole('textbox', { name: '重命名会话' }), { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))
    expect(await screen.findByText('重命名失败，请重试。')).toBeTruthy()
  })

  it('copies the bound workspace path through the injected copyText', async () => {
    const { copyText } = setup()
    await openMenu()
    const item = screen.getByRole('menuitem', { name: '复制工作区路径' })
    await waitFor(() => expect(item.getAttribute('data-disabled')).toBeNull())
    fireEvent.click(item)
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1))
    expect(copyText).toHaveBeenCalledWith('/demo/ws')
    expect(await screen.findByText('已复制工作区路径')).toBeTruthy()
  })

  it('keeps the copy entry disabled while the workspace is unbound', async () => {
    setup({
      handler: withRoutes([
        (request) =>
          request.method === 'GET' && request.url.pathname === '/api/v1/workspace'
            ? jsonResponse(200, { rootPath: null, name: null })
            : undefined,
      ]),
    })
    await openMenu()
    const item = await screen.findByRole('menuitem', { name: '复制工作区路径' })
    await waitFor(() => expect(item.getAttribute('data-disabled')).not.toBeNull())
    fireEvent.click(item)
    expect(screen.queryByText('已复制工作区路径')).toBeNull()
  })

  it('exports the server markdown through the injected downloadText', async () => {
    const handler = vi.fn(withRoutes([
      (request) =>
        request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_1/export'
          ? new Response('# server log', {
              status: 200,
              headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
            })
          : undefined,
    ]))
    const { downloadText, onChanged } = setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '导出 Markdown' }))
    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1))
    expect(downloadText).toHaveBeenCalledWith('重构登录页.md', '# server log')
    expect(onChanged).not.toHaveBeenCalled()
    expect(await screen.findByText('已导出 Markdown')).toBeTruthy()
    expect(requestsOf(handler.mock.calls.map((call) => call[0] as RecordedRequest), 'GET', '/api/v1/sessions/s_1/export')).toHaveLength(1)
  })

  it('falls back to the locally built markdown when the export route fails', async () => {
    const handler = vi.fn(withRoutes([
      (request) =>
        request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_1/export'
          ? jsonResponse(500, { error: { code: 'INTERNAL', message: 'boom' } })
          : undefined,
    ]))
    const { downloadText } = setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '导出 Markdown' }))
    await waitFor(() => expect(downloadText).toHaveBeenCalledTimes(1))
    const call = downloadText.mock.calls[0]
    if (call === undefined) throw new Error('downloadText was not called')
    const [filename, text] = call
    expect(filename).toBe('重构登录页.md')
    expect(text).toContain('# 重构登录页')
    expect(text).toContain('帮我把登录页拆成组件')
    expect(await screen.findByText('服务器导出失败，已改为本地生成。')).toBeTruthy()
    expect(await screen.findByText('已导出 Markdown')).toBeTruthy()
  })

  it('does not call the clear route when the danger confirm is cancelled', async () => {
    const handler = vi.fn(withRoutes([]))
    const { onChanged } = setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '清空会话' }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(document.querySelector('[data-slot="dialog-description"]')?.textContent).toContain('重构登录页')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(requestsOf(handler.mock.calls.map((call) => call[0] as RecordedRequest), 'POST', '/api/v1/sessions/s_1/clear')).toHaveLength(0)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('clears through POST /sessions/:id/clear after the danger confirm', async () => {
    const handler = vi.fn(withRoutes([
      (request) =>
        request.method === 'POST' && request.url.pathname === '/api/v1/sessions/s_1/clear'
          ? noContentResponse()
          : undefined,
    ]))
    const { onChanged } = setup({ handler })
    await openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: '清空会话' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    await waitFor(() => {
      expect(requestsOf(handler.mock.calls.map((call) => call[0] as RecordedRequest), 'POST', '/api/v1/sessions/s_1/clear')).toHaveLength(1)
    })
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })
})
