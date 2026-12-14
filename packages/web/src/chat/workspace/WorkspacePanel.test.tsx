/*
 * Card F2.15 panel shell: an unbound workspace collapses the whole panel
 * to the 未绑定工作区 empty state and fires no requests; the two tabs
 * switch; clicking a file opens the in-panel preview and reports
 * onOpenFile; the back button returns to the tree; pointer-dragging the
 * left-edge handle resizes within min/max and persists the released width.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TreeNode, WorkspaceFile } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import {
  BOUND_WORKSPACE,
  renderPanel,
  requestsFor,
  UNBOUND_WORKSPACE,
  type TreePage,
  type WorkspaceWorld,
} from './harness.js'
import { WORKSPACE_PANEL_WIDTH_STORAGE_KEY } from './width.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  cleanup()
})

const ROOT_PAGE: TreePage = {
  items: [
    { name: 'src', path: 'src', kind: 'dir', childCount: 1 },
    { name: 'README.md', path: 'README.md', kind: 'file', sizeBytes: 12 },
  ],
  nextCursor: null,
}

const FILES: Record<string, WorkspaceFile> = {
  'README.md': { path: 'README.md', kind: 'text', content: 'hello world', sizeBytes: 11, truncated: false },
  'src/logo.png': { path: 'src/logo.png', kind: 'image', mediaType: 'image/png', sizeBytes: 2048, truncated: false },
}

const WORLD: WorkspaceWorld = {
  tree: (path) => {
    if (path === null) return ROOT_PAGE
    return {
      items: [{ name: 'logo.png', path: 'src/logo.png', kind: 'file', sizeBytes: 2048 }],
      nextCursor: null,
    }
  },
  changes: { items: [], nextCursor: null },
  file: (path) => FILES[path] ?? null,
}

function panelOf(container: HTMLElement): HTMLElement {
  const panel = container.querySelector('[data-part="workspace-panel"]')
  if (panel === null || !(panel instanceof HTMLElement)) throw new Error('workspace panel missing')
  return panel
}

/** Pins the panel's rect so the drag math has a container edge to work with. */
function pinPanelRect(panel: HTMLElement, right: number): void {
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right,
    bottom: 400,
    width: right,
    height: 400,
    x: 0,
    y: 0,
    toJSON: () => '',
  })
}

describe('WorkspacePanel', () => {
  it('renders the unbound empty state and fires no requests when workspace is null', () => {
    const harness = renderPanel(null, WORLD)
    expect(screen.getByText('未绑定工作区')).toBeTruthy()
    expect(harness.view.container.querySelector('[data-part="workspace-panel"]')?.getAttribute('data-unbound')).toBe('true')
    expect(harness.requests).toHaveLength(0)
    harness.unmount()
  })

  it('renders the unbound empty state when rootPath is null', () => {
    const harness = renderPanel(UNBOUND_WORKSPACE, WORLD)
    expect(screen.getByText('未绑定工作区')).toBeTruthy()
    expect(harness.requests).toHaveLength(0)
    harness.unmount()
  })

  it('switches between the 文件 and 变更 tabs', async () => {
    const harness = renderPanel(BOUND_WORKSPACE, WORLD)
    const panel = panelOf(harness.view.container)
    await waitFor(() => expect(panel.getAttribute('data-unbound')).toBe('false'))

    expect(screen.getByRole('tab', { name: '文件' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('tab', { name: '变更' }))
    expect(panel.getAttribute('data-tab')).toBe('changes')
    await screen.findByText('暂无变更')
    fireEvent.click(screen.getByRole('tab', { name: '文件' }))
    expect(panel.getAttribute('data-tab')).toBe('files')
    await screen.findByText('README.md')
    harness.unmount()
  })

  it('opens the preview for a clicked file, reports onOpenFile, and goes back', async () => {
    const onOpenFile = vi.fn()
    const harness = renderPanel(BOUND_WORKSPACE, WORLD, { onOpenFile })
    await screen.findByText('README.md')

    fireEvent.click(screen.getByText('README.md'))
    expect(onOpenFile).toHaveBeenCalledTimes(1)
    expect(onOpenFile).toHaveBeenCalledWith('README.md')
    await screen.findByText('hello world')
    expect(screen.getByText('README.md')).toBeTruthy() // path in the preview head

    fireEvent.click(screen.getByLabelText('返回文件列表'))
    await waitFor(() => expect(screen.queryByText('hello world')).toBeNull())
    expect(requestsFor(harness.requests, 'GET', '/api/v1/workspace/file')).toHaveLength(1)
    harness.unmount()
  })

  it('previews a nested image file from the expanded directory', async () => {
    const harness = renderPanel(BOUND_WORKSPACE, WORLD)
    await screen.findByText('README.md')

    const dirRow = harness.view.container.querySelector('[data-part="tree-row"][data-kind="dir"]')
    if (dirRow === null) throw new Error('dir row missing')
    fireEvent.click(dirRow)
    fireEvent.click(await screen.findByText('logo.png'))

    await screen.findByText('图片文件，这里不显示内容')
    const fileRequests = requestsFor(harness.requests, 'GET', '/api/v1/workspace/file')
    expect(fileRequests).toHaveLength(1)
    expect(fileRequests.map((request) => request.url.searchParams.get('path'))).toEqual(['src/logo.png'])
    harness.unmount()
  })

  it('keeps the default width of 240px (R84 details card) and resizes by pointer drag within min/max', () => {
    const harness = renderPanel(BOUND_WORKSPACE, WORLD)
    const panel = panelOf(harness.view.container)
    expect(panel.style.width).toBe('240px')

    const handle = screen.getByLabelText('拖动调整面板宽度')
    pinPanelRect(panel, 1000) // container right edge at x=1000

    // width = 1000 - clientX, clamped to [200, 480] (R84).
    fireEvent.pointerDown(handle, { button: 0, clientX: 660 })
    fireEvent.pointerMove(window, { clientX: 700 })
    expect(panel.style.width).toBe('300px')
    fireEvent.pointerMove(window, { clientX: 400 })
    expect(panel.style.width).toBe('480px') // clamped to the max
    fireEvent.pointerMove(window, { clientX: 830 })
    expect(panel.style.width).toBe('200px') // clamped to the min
    fireEvent.pointerMove(window, { clientX: 700 })
    expect(panel.style.width).toBe('300px')
    fireEvent.pointerUp(window, { clientX: 700 })
    expect(localStorage.getItem(WORKSPACE_PANEL_WIDTH_STORAGE_KEY)).toBe('300')
    harness.unmount()
  })

  it('restores a persisted width on mount', () => {
    localStorage.setItem(WORKSPACE_PANEL_WIDTH_STORAGE_KEY, '420')
    const harness = renderPanel(BOUND_WORKSPACE, WORLD)
    expect(panelOf(harness.view.container).style.width).toBe('420px')
    harness.unmount()
  })

  it('does not resize for non-primary buttons', () => {
    const harness = renderPanel(BOUND_WORKSPACE, WORLD)
    const panel = panelOf(harness.view.container)
    const handle = screen.getByLabelText('拖动调整面板宽度')
    pinPanelRect(panel, 1000)

    fireEvent.pointerDown(handle, { button: 2, clientX: 660 })
    fireEvent.pointerMove(window, { clientX: 700 })
    expect(panel.style.width).toBe('240px')
    fireEvent.pointerUp(window, { clientX: 700 })
    expect(localStorage.getItem(WORKSPACE_PANEL_WIDTH_STORAGE_KEY)).toBeNull()
    harness.unmount()
  })

  it('previews too-large files with the hint state', async () => {
    const world: WorkspaceWorld = {
      ...WORLD,
      file: (path) =>
        path === 'big.log'
          ? { path: 'big.log', kind: 'too-large', sizeBytes: 99_999_999, truncated: false }
          : null,
      tree: () => ({
        items: [{ name: 'big.log', path: 'big.log', kind: 'file', sizeBytes: 99_999_999 }],
        nextCursor: null,
      }),
    }
    const harness = renderPanel(BOUND_WORKSPACE, world)
    fireEvent.click(await screen.findByText('big.log'))
    await screen.findByText('文件过大，无法预览')
    harness.unmount()
  })

  it('shows the tree error state when the root listing fails', async () => {
    const harness = renderPanel(BOUND_WORKSPACE, { ...WORLD, treeFails: true })
    await screen.findByText('目录加载失败')
    expect(harness.view.container.querySelector('[data-part="tree-error"]')).not.toBeNull()
    harness.unmount()
  })

  it('keeps tab content isolated: the changes list renders only in its tab', async () => {
    const world: WorkspaceWorld = {
      ...WORLD,
      changes: {
        items: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 2 }],
        nextCursor: null,
      },
    }
    const harness = renderPanel(BOUND_WORKSPACE, world)
    await screen.findByText('README.md')
    expect(screen.queryByText('+1')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: '变更' }))
    const body = harness.view.container.querySelector('[data-part="workspace-body"]')
    if (body === null) throw new Error('panel body missing')
    await within(body as HTMLElement).findByText('+1')
    expect(within(body as HTMLElement).queryByText('README.md')).toBeNull()
    harness.unmount()
  })

  it('shows the host-controlled preview and reports the back action (F2.7 route)', async () => {
    const onPreviewPathChange = vi.fn()
    const harness = renderPanel(BOUND_WORKSPACE, WORLD, {
      previewPath: 'README.md',
      onPreviewPathChange,
    })
    // The controlled preview renders without any tree interaction.
    await screen.findByText('hello world')
    const path = harness.view.container.querySelector('[data-part="preview-path"]')
    expect(path?.textContent).toBe('README.md')

    // Back reports to the host instead of mutating panel-internal state.
    fireEvent.click(screen.getByLabelText('返回文件列表'))
    expect(onPreviewPathChange).toHaveBeenCalledTimes(1)
    expect(onPreviewPathChange).toHaveBeenCalledWith(null)
    // The host still controls the selection: the preview stays until it
    // feeds `null` back through the prop.
    expect(harness.view.container.querySelector('[data-part="preview-area"]')).not.toBeNull()
    harness.unmount()
  })
})
