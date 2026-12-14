/*
 * Chat page F2.14/F2.15 wiring acceptance, through the real router: the
 * 「…」session menu rides the header actions (opens the menu; a rename
 * PATCHes and invalidates the session list and detail queries), the
 * workspace panel toggles from the title bar with the flag persisted to
 * localStorage, an unbound workspace collapses the panel to its empty
 * state without firing tree requests, and a tree click opens the in-panel
 * preview through the shared open-file entry point (the same function the
 * F2.7 search-result route will call).
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { initI18n } from '../../i18n/index.js'
import { jsonResponse, renderChatRoute, type FetchHandler } from '../../test/chatHarness.js'
import { chatWorld, makeSession } from '../../test/chatWorld.js'
import { resetPreviewStoreForTests } from '../layout/previewStore.js'
import { resetWorkspacePanelStoreForTests } from '../layout/workspacePanel.js'
import { resetDraftsForTests } from '../session/draftStore.js'
import { resetSessionViews } from '../session/viewStore.js'

beforeAll(async () => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverStub, configurable: true })
  }
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetWorkspacePanelStoreForTests()
  resetPreviewStoreForTests()
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

const SESSION = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })

describe('ChatPage session menu (F2.14 wiring)', () => {
  it('mounts the「…」entry in the header actions and opens the menu', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.keyDown(screen.getByRole('button', { name: '会话菜单' }), { key: 'Enter' })
    expect(await screen.findByRole('menu')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: '清空会话' })).toBeTruthy()
    await harness.unmount()
  })

  it('boots `/` into the empty session and mounts the real menu (R109; the no-session placeholders remain only in the transient state)', async () => {
    // Card U17 (specs/web R109): the first entry used to sit on `/` with a
    // disabled「⋯」placeholder and inert static entries — the reported
    // 「首次进入界面，模型/工作区等均不可操作」. The R27 boot gives the
    // header a session, so the real menu and pickers mount like on any
    // session page.
    const EMPTY = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [SESSION, EMPTY], detail: EMPTY })
    const harness = renderChatRoute('/', { handler: world.handler })
    expect(await screen.findByRole('button', { name: '会话菜单' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '选择模型' })).toBeTruthy()
    expect(document.querySelector('[data-slot="session-controls"]')).not.toBeNull()
    // The disabled placeholder pair is gone from the action group.
    expect(
      document.querySelector('[data-slot="header-actions"]')?.querySelector('button[disabled]'),
    ).toBeNull()
    await harness.unmount()
  })

  it('invalidates the session list and detail after a menu rename', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })
    const listGetsBefore = world.requests.filter(
      (request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions',
    ).length

    fireEvent.keyDown(screen.getByRole('button', { name: '会话菜单' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '重命名会话' })
    fireEvent.change(input, { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: '重命名' }))

    await waitFor(() => {
      expect(
        world.requests.some((request) => request.method === 'PATCH' && request.url.pathname === '/api/v1/sessions/s_01'),
      ).toBe(true)
    })
    await waitFor(() => {
      const listGets = world.requests.filter(
        (request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions',
      ).length
      const detailGets = world.requests.filter(
        (request) => request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_01',
      ).length
      expect(listGets).toBeGreaterThan(listGetsBefore)
      expect(detailGets).toBeGreaterThan(1)
    })
    await harness.unmount()
  })
})

describe('ChatPage workspace panel (F2.15 wiring)', () => {
  /** Answers the workspace binding, then falls through to `handler`. */
  function withWorkspace(handler: FetchHandler, workspace: unknown): FetchHandler {
    return (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/workspace') {
        return jsonResponse(200, workspace)
      }
      return handler(request)
    }
  }

  it('toggles the right split from the title bar and persists the flag', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', {
      handler: withWorkspace(world.handler, { rootPath: '/tmp/ws', name: 'ws' }),
    })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })
    expect(document.querySelector('[data-part="workspace-panel"]')).toBeNull()

    const toggle = screen.getByRole('button', { name: '工作区面板' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(toggle)
    expect(await screen.findByText('目录加载失败')).toBeTruthy()
    expect(document.querySelector('[data-part="workspace-panel"]')).not.toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.getItem('infinia.workspacePanel.open')).toBe('true')

    fireEvent.click(toggle)
    await waitFor(() => {
      expect(document.querySelector('[data-part="workspace-panel"]')).toBeNull()
    })
    expect(localStorage.getItem('infinia.workspacePanel.open')).toBe('false')
    await harness.unmount()
  })

  it('starts open when the persisted flag is set', async () => {
    localStorage.setItem('infinia.workspacePanel.open', 'true')
    resetWorkspacePanelStoreForTests()
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', {
      handler: withWorkspace(world.handler, { rootPath: '/tmp/ws', name: 'ws' }),
    })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })
    expect(document.querySelector('[data-part="workspace-panel"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: '工作区面板' }).getAttribute('aria-pressed')).toBe('true')
    await harness.unmount()
  })

  it('shows the unbound empty state and fires no tree requests', async () => {
    const EMPTY = makeSession({ id: 's_empty', title: '' })
    const world = chatWorld({ sessions: [SESSION, EMPTY], detail: EMPTY })
    const harness = renderChatRoute('/', {
      handler: withWorkspace(world.handler, { rootPath: null, name: null }),
    })
    await screen.findByRole('heading', { name: '新会话' })

    fireEvent.click(screen.getByRole('button', { name: '工作区面板' }))
    await waitFor(() => {
      const panel = document.querySelector('[data-part="workspace-panel"]')
      expect(panel).not.toBeNull()
      expect(panel?.getAttribute('data-unbound')).toBe('true')
    })
    expect(document.querySelector('[data-part="workspace-unbound"]')?.textContent).toBe('未绑定工作区')
    expect(world.requests.filter((request) => request.url.pathname === '/api/v1/workspace/tree')).toHaveLength(0)
    await harness.unmount()
  })

  it('opens the file preview inside the panel when a tree row is clicked', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const handler: FetchHandler = (request) => {
      const { pathname, searchParams } = request.url
      if (request.method === 'GET' && pathname === '/api/v1/workspace') {
        return jsonResponse(200, { rootPath: '/tmp/ws', name: 'ws' })
      }
      if (request.method === 'GET' && pathname === '/api/v1/workspace/tree') {
        return jsonResponse(200, {
          items: [{ name: 'README.md', path: 'README.md', kind: 'file', sizeBytes: 11 }],
          nextCursor: null,
        })
      }
      if (request.method === 'GET' && pathname === '/api/v1/workspace/file') {
        return jsonResponse(200, {
          path: searchParams.get('path') ?? '',
          kind: 'text',
          content: 'hello world',
          sizeBytes: 11,
          truncated: false,
        })
      }
      return world.handler(request)
    }
    const harness = renderChatRoute('/sessions/s_01', { handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.click(screen.getByRole('button', { name: '工作区面板' }))
    fireEvent.click(await screen.findByText('README.md'))
    expect(await screen.findByText('hello world')).toBeTruthy()
    expect(document.querySelector('[data-part="preview-path"]')?.textContent).toBe('README.md')
    await harness.unmount()
  })
})
