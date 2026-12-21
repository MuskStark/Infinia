/*
 * Card F1.5 acceptance: the four result kinds (pages from the nav item
 * table, new session, session search — asserting the `query`/`limit` params
 * sent to the fake API — and workspace files via the bounded-BFS crawl),
 * arrow/enter keyboard navigation, Escape closing, and the title band's
 * search button opening the same palette. All navigation assertions read the
 * harness's location probe; no real network anywhere.
 */
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { TitleBand } from '../app/TitleBand.js'
import type { FetchHandler } from '../test/chatHarness.js'
import { jsonResponse } from '../test/chatHarness.js'
import { openCommandPalette } from './paletteStore.js'
import { GlobalShortcuts } from '../shortcuts/GlobalShortcuts.js'
import {
  renderPalette,
  sessionsHandler,
  type PaletteHarness,
} from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

/** Types into the palette input and waits for the dialog. */
async function openPalette(): Promise<HTMLInputElement> {
  openCommandPalette()
  const dialog = await screen.findByRole('dialog')
  const input = dialog.querySelector('input')
  if (input === null) throw new Error('palette input missing')
  return input as unknown as HTMLInputElement
}

describe('CommandPalette', () => {
  it('shows the page group on an empty query and jumps to a page', async () => {
    const app = renderPalette()
    await openPalette()

    expect(screen.getByText('Flow')).toBeTruthy()
    expect(screen.getByText('设置')).toBeTruthy()
    expect(screen.getByText('新建会话')).toBeTruthy()

    fireEvent.click(screen.getByText('Flow'))
    // R40: the page entry is the canvas entry route.
    await waitFor(() => expect(app.location()).toBe('/flow'))
    expect(app.requests).toHaveLength(0) // page jump needs no API
    app.unmount()
  })

  it('keeps 定时任务 in the page group after it left the rail and never lists Agent (R105)', async () => {
    const app = renderPalette()
    await openPalette()

    expect(screen.getByText('定时任务')).toBeTruthy()
    expect(screen.queryByText('Agent')).toBeNull()

    fireEvent.click(screen.getByText('定时任务'))
    await waitFor(() => expect(app.location()).toBe('/schedules'))
    app.unmount()
  })

  it('new session navigates to / and calls the injectable onNewSession', async () => {
    const onNewSession = vi.fn()
    const app = renderPalette({ paletteProps: { onNewSession, searchDebounceMs: 0 } })
    await openPalette()

    fireEvent.click(screen.getByText('新建会话'))
    await waitFor(() => expect(app.location()).toBe('/'))
    expect(onNewSession).toHaveBeenCalledTimes(1)
    app.unmount()
  })

  it('searches sessions with a debounced query=…&limit=30 request and switches to one', async () => {
    const app = renderPalette({
      handler: sessionsHandler(['Alpha chat', 'Beta notes']),
      paletteProps: { searchDebounceMs: 0 },
    })
    const input = await openPalette()

    fireEvent.change(input, { target: { value: 'alp' } })
    const item = await screen.findByText('Alpha chat')

    const sessionRequests = app.requests.filter((request) => request.url.pathname === '/api/v1/sessions')
    expect(sessionRequests).toHaveLength(1)
    expect(sessionRequests[0]?.url.searchParams.get('query')).toBe('alp')
    expect(sessionRequests[0]?.url.searchParams.get('limit')).toBe('30')

    fireEvent.click(item)
    await waitFor(() => expect(app.location()).toBe('/sessions/s_1'))
    app.unmount()
  })

  it('finds workspace files with a bounded BFS and calls onOpenWorkspaceFile(path)', async () => {
    const treePages = new Map<string, { items: TreeNode[]; nextCursor: string | null }>([
      ['', {
        items: [
          { name: 'README.md', path: 'README.md', kind: 'file', sizeBytes: 10 },
          { name: 'src', path: 'src', kind: 'dir', childCount: 1 },
          { name: 'docs', path: 'docs', kind: 'dir', childCount: 0 },
        ],
        nextCursor: null,
      }],
      ['src', { items: [{ name: 'reader.ts', path: 'src/reader.ts', kind: 'file', sizeBytes: 4 }], nextCursor: null }],
      ['docs', { items: [], nextCursor: null }],
    ])
    const handler: FetchHandler = (request) => {
      if (request.method === 'GET' && request.url.pathname === '/api/v1/workspace/tree') {
        const page = treePages.get(request.url.searchParams.get('path') ?? '')
        if (page === undefined) {
          return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such dir' } })
        }
        return jsonResponse(200, page)
      }
      return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
    }
    const onOpenWorkspaceFile = vi.fn()
    const app = renderPalette({
      handler,
      paletteProps: { onOpenWorkspaceFile, searchDebounceMs: 0 },
    })
    const input = await openPalette()

    fireEvent.change(input, { target: { value: 'read' } })
    const item = await screen.findByText('src/reader.ts')

    const treeRequests = app.requests.filter((request) => request.url.pathname === '/api/v1/workspace/tree')
    // Bounded BFS: the root (no path param), then each queued directory.
    expect(treeRequests.map((request) => request.url.searchParams.get('path'))).toEqual([null, 'src', 'docs'])

    fireEvent.click(item)
    await waitFor(() => expect(onOpenWorkspaceFile).toHaveBeenCalledWith('src/reader.ts'))
    app.unmount()
  })

  it('moves the selection with ArrowDown and runs it with Enter', async () => {
    const app = renderPalette()
    const input = await openPalette()

    const selected = (): string | null => {
      const item = document.querySelector('[cmdk-item][aria-selected="true"]')
      return item === null ? null : (item.getAttribute('aria-selected') === 'true' ? (item.textContent ?? '') : null)
    }
    await waitFor(() => expect(selected()).toBe('工作'))

    // R105 (card U13) renamed the rail entries and dropped 扩展/定时任务
    // from the rail; the palette's page group follows the item table's real
    // destinations (Agent has none), so the second entry is now Flow.
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    await waitFor(() => expect(selected()).toBe('Flow'))
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(app.location()).toBe('/flow'))
    app.unmount()
  })

  it('closes on Escape', async () => {
    const app = renderPalette()
    const input = await openPalette()
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    app.unmount()
  })

  // 〔2026-12-13 补 · 代码审查; R91〕: Mod+K reaches the document listener
  // from the palette's own focused input, so the same key closes the palette.
  // jsdom's UA is not a Mac; stub one so Mod is ⌘ (metaKey), as on the desktop.
  it('closes on Mod+K pressed inside the palette input', async () => {
    const realUserAgent = window.navigator.userAgent
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
      configurable: true,
    })
    try {
      const app = renderPalette({ extra: <GlobalShortcuts /> })
      await openPalette()
      fireEvent.keyDown(screen.getByRole('dialog').querySelector('input') as HTMLInputElement, {
        key: 'k',
        metaKey: true,
        bubbles: true,
      })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      app.unmount()
    } finally {
      Object.defineProperty(window.navigator, 'userAgent', { value: realUserAgent, configurable: true })
    }
  })

  it('does not query sessions or files while the query is empty', async () => {
    const app = renderPalette({ handler: sessionsHandler(['Alpha chat']), paletteProps: { searchDebounceMs: 0 } })
    await openPalette()
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(screen.getByText('新建会话')).toBeTruthy()
    expect(screen.queryByText('Alpha chat')).toBeNull()
    expect(app.requests).toHaveLength(0)
    app.unmount()
  })
})

describe('title band search button', () => {
  it('opens the command palette', async () => {
    const app = renderPalette({ paletteProps: { searchDebounceMs: 0 }, extra: <TitleBand /> })
    // RouterProvider mounts asynchronously; wait for the band first.
    await screen.findByTestId('title-band')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    app.unmount()
  })
})
