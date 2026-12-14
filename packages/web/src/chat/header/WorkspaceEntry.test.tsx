// specs/web R116 acceptance (card P3): the header workspace entry shows the
// OPEN session's effective directory (GET /workspace?sessionId=, the project
// root, specs/projects R10), and clicking opens a small menu — the full path
// (click to copy), the desktop-only「在访达/资源管理器中显示」reveal and the
// 复制目录路径 copy item. Unbound keeps the inert entry. No directory picker
// exists here (R6: sessions cannot change directory).
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

import { initI18n } from '../../i18n/index.js'
import { createFakePlatform } from '../../test/fakePlatform.js'
import { jsonResponse, type FetchHandler } from '../../test/chatHarness.js'
import { PlatformProvider } from '../../platform/PlatformProvider.js'
import { installMenuDomStubs, renderWithHeaderProviders } from './harness.js'
import { WorkspaceEntry } from './WorkspaceEntry.js'

beforeAll(async () => {
  installMenuDomStubs()
  await initI18n()
})

afterEach(cleanup)

const PROJECT_WORKSPACE: FetchHandler = (request) => {
  if (request.url.pathname !== '/api/v1/workspace') {
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return request.url.searchParams.get('sessionId') === 's_1'
    ? jsonResponse(200, { rootPath: '/tmp/proj-a', name: 'proj-a' })
    : jsonResponse(200, { rootPath: '/tmp/host-ws', name: 'host-ws' })
}

function renderEntry(sessionId: string | null, handler: FetchHandler = PROJECT_WORKSPACE, desktop = false): void {
  const ui: ReactNode = (
    <PlatformProvider platform={createFakePlatform({ desktop, revealed: true })}>
      <WorkspaceEntry sessionId={sessionId} />
    </PlatformProvider>
  )
  renderWithHeaderProviders(ui, handler)
}

describe('WorkspaceEntry (R116)', () => {
  it('shows the open session project directory from ?sessionId= and opens the menu with the full path', async () => {
    renderEntry('s_1')
    const entry = await screen.findByRole('button', { name: /proj-a/ })
    expect(entry.getAttribute('data-part')).toBe('workspace-entry')
    fireEvent.keyDown(entry, { key: 'Enter' })
    const menu = await screen.findByTestId('workspace-menu')
    expect(menu.textContent).toContain('/tmp/proj-a')
  })

  it('copies the full path when the path item is clicked', async () => {
    const platform = createFakePlatform({ desktop: true })
    const copyText = vi.fn(() => Promise.resolve())
    platform.copyText = copyText
    renderWithHeaderProviders(
      <PlatformProvider platform={platform}>
        <WorkspaceEntry sessionId="s_1" />
      </PlatformProvider>,
      PROJECT_WORKSPACE,
    )
    fireEvent.keyDown(await screen.findByRole('button', { name: /proj-a/ }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '/tmp/proj-a' }))
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('/tmp/proj-a')
    })
  })

  it('offers 复制目录路径 and the desktop-only reveal item on a desktop', async () => {
    const platform = createFakePlatform({ desktop: true, revealed: true })
    const reveal = vi.fn(() => Promise.resolve(true))
    platform.revealInFolder = reveal
    const copyText = vi.fn(() => Promise.resolve())
    platform.copyText = copyText
    renderWithHeaderProviders(
      <PlatformProvider platform={platform}>
        <WorkspaceEntry sessionId="s_1" />
      </PlatformProvider>,
      PROJECT_WORKSPACE,
    )
    fireEvent.keyDown(await screen.findByRole('button', { name: /proj-a/ }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '在访达/资源管理器中显示' }))
    await waitFor(() => {
      expect(reveal).toHaveBeenCalledWith('/tmp/proj-a')
    })
    fireEvent.keyDown(await screen.findByRole('button', { name: /proj-a/ }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制目录路径' }))
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('/tmp/proj-a')
    })
  })

  it('hides the reveal item in a plain browser', async () => {
    renderEntry('s_1', PROJECT_WORKSPACE, false)
    fireEvent.keyDown(await screen.findByRole('button', { name: /proj-a/ }), { key: 'Enter' })
    const menu = await screen.findByTestId('workspace-menu')
    expect(menu.textContent).not.toContain('在访达/资源管理器中显示')
    expect(menu.textContent).toContain('复制目录路径')
  })

  it('falls back to the host-level binding when no session is open', async () => {
    renderEntry(null)
    const entry = await screen.findByRole('button', { name: /host-ws/ })
    expect(entry.getAttribute('data-part')).toBe('workspace-entry')
  })

  it('keeps the inert 不使用工作目录 entry while unbound', async () => {
    renderEntry('s_1', (request) =>
      request.url.pathname === '/api/v1/workspace'
        ? jsonResponse(200, { rootPath: null, name: null })
        : jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } }),
    )
    const entry = await screen.findByRole('button', { name: /不使用工作目录/ })
    fireEvent.keyDown(entry, { key: 'Enter' })
    expect(screen.queryByTestId('workspace-menu')).toBeNull()
  })
})
