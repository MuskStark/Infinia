/*
 * ChatPage session actions, split out of ChatPage.test.tsx (file-size rule):
 * the list-bar row menu against the real router — delete behind a confirm
 * dialog, and the specs/web R104 removal fallback (card U12: deleting or
 * archiving the ACTIVE session shows the last remaining session, or the
 * new-session empty state when none remains), plus pin/archive/rename
 * firing exactly one PATCH each.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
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

function rowOf(title: string): HTMLElement {
  // R82: the list is one flat column — the rows carry the title text
  // directly (card V-H: the row is a div[role=button] with
  // data-part="session-row", not a <button>). The title also renders in the
  // header crumb, so scope to the list.
  const sidebar = screen.getByRole('complementary', { name: '会话列表' })
  const row = within(sidebar).getByText(title).closest('[data-part="session-row"]')
  if (row === null) throw new Error(`no session row for ${title}`)
  return row as HTMLElement
}

/** A two-session world that serves both session details. */
function twoSessionWorld(): { handler: FetchHandler; requests: ReturnType<typeof chatWorld>['requests'] } {
  const A = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })
  const B = makeSession({ id: 's_02', title: '整理周报要点' })
  const world = chatWorld({ sessions: [A, B] })
  const handler: FetchHandler = (request) => {
    if (request.method === 'GET' && request.url.pathname === '/api/v1/sessions/s_02') {
      return jsonResponse(200, B)
    }
    return world.handler(request)
  }
  return { handler, requests: world.requests }
}

describe('ChatPage session actions', () => {
  it('confirms before deleting, then calls the delete API once', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))

    // No API call while the confirm dialog is open.
    expect(world.requests.some((request) => request.method === 'DELETE')).toBe(false)
    expect(await screen.findByText('删除「修复登录页暗色对比度」？此操作无法撤销。')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(world.requests.some((request) => request.method === 'DELETE')).toBe(false)

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    await waitFor(() => {
      const deletes = world.requests.filter((request) => request.method === 'DELETE')
      expect(deletes).toHaveLength(1)
      expect(deletes[0]?.url.pathname).toBe('/api/v1/sessions/s_01')
    })
    await harness.unmount()
  })

  // specs/web R104 (card U12): removing the ACTIVE session (delete or
  // archive from its row menu) shows the last remaining session, or the
  // new-session empty state when none remains.
  it('shows the last remaining session after archiving the active one', async () => {
    const world = twoSessionWorld()
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '归档' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '整理周报要点' })).toBeTruthy()
    })
    await harness.unmount()
  })

  it('shows the last remaining session after deleting the active one', async () => {
    const world = twoSessionWorld()
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '整理周报要点' })).toBeTruthy()
    })
    await harness.unmount()
  })

  it('falls back to the new-session empty state when the last session is deleted', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    const harness = renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }))
    fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '新会话' })).toBeTruthy()
    })
    // The welcome empty state rides the route change (R84).
    expect(await screen.findByText('今天想做点什么？')).toBeTruthy()
    await harness.unmount()
  })

  it('pins and archives through one PATCH each', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '置顶' }))
    await waitFor(() => {
      const patches = world.requests.filter((request) => request.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]?.bodyText ?? '{}')).toEqual({ pinned: true })
    })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '归档' }))
    await waitFor(() => {
      const patches = world.requests.filter((request) => request.method === 'PATCH')
      expect(patches).toHaveLength(2)
      expect(JSON.parse(patches[1]?.bodyText ?? '{}')).toEqual({ archived: true })
    })
  })

  it('renames through PATCH with the committed title', async () => {
    const world = chatWorld({ sessions: [SESSION] })
    renderChatRoute('/sessions/s_01', { handler: world.handler })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })

    fireEvent.contextMenu(rowOf('修复登录页暗色对比度'))
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const input = await screen.findByRole('textbox', { name: '重命名会话' })
    fireEvent.change(input, { target: { value: '  新标题  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      const patches = world.requests.filter((request) => request.method === 'PATCH')
      expect(patches).toHaveLength(1)
      expect(JSON.parse(patches[0]?.bodyText ?? '{}')).toEqual({ title: '新标题' })
    })
  })
})
