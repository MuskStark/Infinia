/*
 * Shell wiring acceptance (F1.5 × F2.15/F2.7): the AppShell's command
 * palette, given a workspace-file item, navigates to the new-session page,
 * opens the workspace panel and previews the file — the real router (root
 * route = AppShell) with the real ChatPage picking the path up from the
 * preview store. Rendered through renderChatRoute, exactly like production
 * (palette + panel flag + preview store are module state, reset per test).
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { TreeNode } from '@infinia/v2-protocol'

import { installPaletteDomStubs } from '../command/harness.js'
import { openCommandPalette, resetCommandPaletteStoreForTests } from '../command/paletteStore.js'
import { initI18n } from '../i18n/index.js'
import { jsonResponse, renderChatRoute, type FetchHandler } from '../test/chatHarness.js'
import { chatWorld, makeSession } from '../test/chatWorld.js'
import { resetPreviewStoreForTests } from '../chat/layout/previewStore.js'
import { resetWorkspacePanelStoreForTests } from '../chat/layout/workspacePanel.js'
import { resetDraftsForTests } from '../chat/session/draftStore.js'
import { resetSessionViews } from '../chat/session/viewStore.js'

beforeAll(async () => {
  installPaletteDomStubs()
  await initI18n()
})

beforeEach(() => {
  localStorage.clear()
  resetWorkspacePanelStoreForTests()
  resetPreviewStoreForTests()
  resetCommandPaletteStoreForTests()
  resetSessionViews()
  resetDraftsForTests()
})

afterEach(cleanup)

const SESSION = makeSession({ id: 's_01', title: '修复登录页暗色对比度' })

function shellWorld(): FetchHandler {
  const world = chatWorld({ sessions: [SESSION] })
  const treePages = new Map<string, { items: TreeNode[]; nextCursor: string | null }>([
    ['', { items: [{ name: 'README.md', path: 'README.md', kind: 'file', sizeBytes: 11 }], nextCursor: null }],
  ])
  return (request) => {
    const { pathname, searchParams } = request.url
    if (request.method === 'GET' && pathname === '/api/v1/workspace') {
      return jsonResponse(200, { rootPath: '/tmp/ws', name: 'ws' })
    }
    if (request.method === 'GET' && pathname === '/api/v1/workspace/tree') {
      const page = treePages.get(searchParams.get('path') ?? '')
      if (page === undefined) {
        return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such dir' } })
      }
      return jsonResponse(200, page)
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
}

describe('AppShell palette → workspace file', () => {
  it('a workspace-file item navigates to / and previews the file in the panel', async () => {
    const harness = renderChatRoute('/sessions/s_01', { handler: shellWorld() })
    await screen.findByRole('heading', { name: '修复登录页暗色对比度' })
    expect(document.querySelector('[data-part="workspace-panel"]')).toBeNull()

    openCommandPalette()
    const dialog = await screen.findByRole('dialog')
    const input = dialog.querySelector('input')
    if (input === null) throw new Error('palette input missing')
    fireEvent.change(input, { target: { value: 'read' } })
    fireEvent.click(await screen.findByText('README.md'))

    // The new-session page replaces the session page…
    await screen.findByRole('heading', { name: '新会话' })
    // …and the workspace panel opened around the file preview.
    await waitFor(() => {
      expect(document.querySelector('[data-part="workspace-panel"]')).not.toBeNull()
    })
    expect(await screen.findByText('hello world')).toBeTruthy()
    expect(document.querySelector('[data-part="preview-path"]')?.textContent).toBe('README.md')
    await harness.unmount()
  })
})
