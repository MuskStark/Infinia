/*
 * Card F2.15 树懒加载: the first level requests the root only (no `path`
 * query param); expanding a directory requests exactly that directory;
 * a paged-off listing shows the truncated hint; an empty directory shows
 * its empty state. All assertions read the recorded fake-fetch requests.
 */
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@infinia/v2-protocol'

import { initI18n } from '../../i18n/index.js'
import { renderTree, requestsFor, type TreePage, type WorkspaceWorld } from './harness.js'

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
    { name: 'src', path: 'src', kind: 'dir', childCount: 2 },
    { name: 'README.md', path: 'README.md', kind: 'file', sizeBytes: 12 },
  ],
  nextCursor: null,
}

const SRC_PAGE: TreePage = {
  items: [
    { name: 'a.ts', path: 'src/a.ts', kind: 'file', sizeBytes: 10 },
    { name: 'logo.png', path: 'src/logo.png', kind: 'file', sizeBytes: 2048 },
  ],
  nextCursor: null,
}

function world(tree: (path: string | null) => TreePage): WorkspaceWorld {
  return {
    tree,
    changes: { items: [], nextCursor: null },
    file: () => null,
  }
}

function defaultWorld(): WorkspaceWorld {
  return world((path) => (path === null ? ROOT_PAGE : path === 'src' ? SRC_PAGE : { items: [], nextCursor: null }))
}

describe('FileTree lazy loading', () => {
  it('requests only the root listing on mount, without a path param', async () => {
    const harness = renderTree(defaultWorld(), { selectedPath: null, onOpenFile: () => {} })

    await screen.findByText('README.md')
    const treeRequests = requestsFor(harness.requests, 'GET', '/api/v1/workspace/tree')
    expect(treeRequests).toHaveLength(1)
    expect(treeRequests.map((request) => request.url.searchParams.has('path'))).toEqual([false])
    expect(treeRequests.map((request) => request.url.pathname)).toEqual(['/api/v1/workspace/tree'])
    harness.unmount()
  })

  it('requests a directory only when it is expanded, with path=<dir>', async () => {
    const harness = renderTree(defaultWorld(), { selectedPath: null, onOpenFile: () => {} })

    await screen.findByText('README.md')
    expect(requestsFor(harness.requests, 'GET', '/api/v1/workspace/tree')).toHaveLength(1)
    expect(screen.queryByText('a.ts')).toBeNull()

    const dirRow = harness.view.container.querySelector('[data-part="tree-row"][data-kind="dir"][data-path="src"]')
    if (dirRow === null) throw new Error('src dir row missing')
    fireEvent.click(dirRow)

    await screen.findByText('a.ts')
    const treeRequests = requestsFor(harness.requests, 'GET', '/api/v1/workspace/tree')
    expect(treeRequests).toHaveLength(2)
    expect(treeRequests.map((request) => request.url.searchParams.get('path'))).toEqual([null, 'src'])
    expect(screen.getByText('logo.png')).toBeTruthy()
    harness.unmount()
  })

  it('does not re-request a directory that stays expanded', async () => {
    const harness = renderTree(defaultWorld(), { selectedPath: null, onOpenFile: () => {} })
    await screen.findByText('README.md')

    const dirRow = harness.view.container.querySelector('[data-part="tree-row"][data-kind="dir"]')
    if (dirRow === null) throw new Error('dir row missing')
    fireEvent.click(dirRow)
    await screen.findByText('a.ts')
    fireEvent.click(dirRow) // collapse
    fireEvent.click(dirRow) // expand again — cached, no extra fetch
    await screen.findByText('a.ts')

    expect(requestsFor(harness.requests, 'GET', '/api/v1/workspace/tree')).toHaveLength(2)
    harness.unmount()
  })

  it('shows the truncated hint when a listing page is paged off', async () => {
    const truncated: TreePage = {
      items: [{ name: 'many', path: 'many', kind: 'dir', childCount: 99 }],
      nextCursor: 'cursor-1',
    }
    const harness = renderTree(world(() => truncated), { selectedPath: null, onOpenFile: () => {} })

    await screen.findByText('条目过多，只显示前面一部分')
    expect(harness.view.container.querySelector('[data-part="tree-truncated"]')).not.toBeNull()
    harness.unmount()
  })

  it('shows the empty state for a directory without children', async () => {
    const harness = renderTree(
      world((path) => {
        if (path === null) return ROOT_PAGE
        return { items: [], nextCursor: null }
      }),
      { selectedPath: null, onOpenFile: () => {} },
    )
    await screen.findByText('README.md')

    const dirRow = harness.view.container.querySelector('[data-part="tree-row"][data-kind="dir"]')
    if (dirRow === null) throw new Error('dir row missing')
    fireEvent.click(dirRow)

    await screen.findByText('此目录为空')
    expect(harness.view.container.querySelector('[data-part="tree-empty"]')).not.toBeNull()
    harness.unmount()
  })

  it('fires onOpenFile with the file path and highlights the selected row', async () => {
    const onOpenFile = vi.fn()
    const harness = renderTree(defaultWorld(), { selectedPath: null, onOpenFile })

    const row = await screen.findByText('README.md')
    fireEvent.click(row)
    expect(onOpenFile).toHaveBeenCalledTimes(1)
    expect(onOpenFile).toHaveBeenCalledWith('README.md')
    // The panel owns selection; with none passed, no row claims aria-current.
    const fileRow = harness.view.container.querySelector('[data-part="tree-row"][data-kind="file"][data-path="README.md"]')
    expect(fileRow?.getAttribute('aria-current')).toBeNull()
    harness.unmount()

    // With a selection handed down by the panel, the row is highlighted.
    const selected = renderTree(defaultWorld(), { selectedPath: 'README.md', onOpenFile: () => {} })
    await screen.findByText('README.md')
    const selectedRow = selected.view.container.querySelector(
      '[data-part="tree-row"][data-kind="file"][data-path="README.md"]',
    )
    expect(selectedRow?.getAttribute('aria-current')).toBe('true')
    selected.unmount()
  })

  it('shows an error state when a listing request fails', async () => {
    const failing: WorkspaceWorld = {
      ...world(() => ({ items: [], nextCursor: null })),
      treeFails: true,
    }
    const harness = renderTree(failing, { selectedPath: null, onOpenFile: () => {} })

    await screen.findByText('目录加载失败')
    expect(harness.view.container.querySelector('[data-part="tree-error"]')).not.toBeNull()
    harness.unmount()
  })
})
