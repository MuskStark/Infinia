/*
 * Bounded-BFS workspace search (card F1.5): the two hard bounds (500 file
 * matches, 100 directory requests), cursor paging within one directory,
 * skipping a failed directory without blanking the search, and the
 * empty-query short-circuit. The API seam is a bare stub of listTree.
 */
import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@infinia/v2-protocol'

import {
  WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS,
  WORKSPACE_SEARCH_MAX_FILES,
  searchWorkspaceFiles,
  type WorkspaceTreeApi,
} from './workspaceSearch.js'

type TreePage = { items: TreeNode[]; nextCursor: string | null }

function file(name: string, path = name): TreeNode {
  return { name, path, kind: 'file', sizeBytes: 1 }
}

function dir(name: string, path = name, childCount = 0): TreeNode {
  return { name, path, kind: 'dir', childCount }
}

function apiFrom(pages: (path: string | null) => TreePage, count: { requests: number }): WorkspaceTreeApi {
  return {
    listTree: vi.fn(async (params) => {
      count.requests += 1
      return pages(params.path ?? null)
    }),
  }
}

describe('searchWorkspaceFiles', () => {
  it('returns nothing and requests nothing for an empty query', async () => {
    const count = { requests: 0 }
    const api = apiFrom(() => ({ items: [file('a.txt')], nextCursor: null }), count)
    const result = await searchWorkspaceFiles(api, '   ')
    expect(result).toEqual([])
    expect(count.requests).toBe(0)
  })

  it('stops at 500 matches even when more files match', async () => {
    const count = { requests: 0 }
    const many = Array.from({ length: WORKSPACE_SEARCH_MAX_FILES + 100 }, (_, i) => file(`f${i}.txt`))
    const api = apiFrom(() => ({ items: many, nextCursor: null }), count)
    const result = await searchWorkspaceFiles(api, 'f')
    expect(result).toHaveLength(WORKSPACE_SEARCH_MAX_FILES)
    expect(count.requests).toBe(1)
  })

  it('stops at the directory-request budget on a bottomless tree', async () => {
    const count = { requests: 0 }
    let next = 0
    const api = apiFrom(() => {
      const a = `d${next++}`
      const b = `d${next++}`
      return { items: [dir(a, a, 2), dir(b, b, 2)], nextCursor: null }
    }, count)
    const result = await searchWorkspaceFiles(api, 'zzz')
    expect(result).toEqual([])
    expect(count.requests).toBe(WORKSPACE_SEARCH_MAX_DIRECTORY_REQUESTS)
  })

  it('follows a directory cursor before moving to the next directory', async () => {
    const count = { requests: 0 }
    const byPath = new Map<string, TreePage>([
      ['', { items: [file('other.md'), dir('src', 'src', 1)], nextCursor: 'c1' }],
      ['src', { items: [file('wanted.txt')], nextCursor: null }],
    ])
    const api: WorkspaceTreeApi = {
      listTree: vi.fn(async (params) => {
        count.requests += 1
        if (params.cursor !== undefined) {
          // Second page of the root listing.
          return { items: [file('root-hit.txt')], nextCursor: null }
        }
        const page = byPath.get(params.path ?? '')
        if (page === undefined) throw new Error('unexpected dir')
        return page
      }),
    }
    const result = await searchWorkspaceFiles(api, 'hit')
    // Two requests for the paged root, then the queued src directory (whose
    // only file does not match).
    expect(count.requests).toBe(3)
    expect(result.map((node) => node.path)).toEqual(['root-hit.txt'])
  })

  it('skips a failing directory and keeps crawling the rest', async () => {
    const count = { requests: 0 }
    const api: WorkspaceTreeApi = {
      listTree: vi.fn(async (params) => {
        count.requests += 1
        const path = params.path ?? null
        if (path === 'bad') throw new Error('permission denied')
        if (path === null) return { items: [dir('bad', 'bad', 1), dir('ok', 'ok', 1)], nextCursor: null }
        return { items: [file('found.txt')], nextCursor: null }
      }),
    }
    const result = await searchWorkspaceFiles(api, 'found')
    expect(count.requests).toBe(3) // root, bad (failed), ok
    expect(result.map((node) => node.path)).toEqual(['found.txt'])
  })
})
