// Card W-F (specs/web R163 · E286, specs/http R46, specs/session R26): the
// sidebar's order arithmetic — the insertion value is the midpoint of the two
// neighbouring rows' `order`, ±1000 at the list ends, (index+1)*1000 into an
// all-never-ordered list — and the PATCH mutation hook: ONE optimistic PATCH
// that folds `order` into the sessions list cache, rolls the cache back and
// fires the existing save-failure toast on error, and invalidates the list on
// settle (the useSessionActions discipline, queries.ts).
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { ToastHost } from '@infinia/v2-ui'
import type { Api } from '@infinia/v2-client'
import type { Session, SessionList } from '@infinia/v2-protocol'

import { ApiProvider } from '../chat/session/api.js'
import { SESSIONS_QUERY_KEY, useSessionsQuery } from '../chat/session/queries.js'
import { initI18n } from '../i18n/index.js'
import { computeInsertionOrder, useSessionReorder, type OrderRow } from './sessionOrder.js'

beforeAll(async () => {
  await initI18n()
})

// ─── computeInsertionOrder (R163's persistence values, E286) ───

function row(id: string, order: number | undefined): OrderRow {
  return { id, order }
}

describe('computeInsertionOrder (specs/web R163)', () => {
  it('midpoints the two ordered neighbours (E286 / acceptance: 5 and 10 → 7.5)', () => {
    expect(computeInsertionOrder([row('u2', 5), row('u1', 10)], 1)).toBe(7.5)
  })

  it('the top of an ordered list is first − 1000', () => {
    expect(computeInsertionOrder([row('a', 20), row('b', 30)], 0)).toBe(-980)
    expect(computeInsertionOrder([row('a', 5)], 0)).toBe(-995)
  })

  it('the bottom of an ordered list is last + 1000', () => {
    expect(computeInsertionOrder([row('a', 10)], 1)).toBe(1010)
  })

  it('an all-never-ordered list gives (index + 1) * 1000, edges included (E286)', () => {
    const candidates = [row('b', undefined), row('c', undefined)]
    expect(computeInsertionOrder(candidates, 0)).toBe(1000)
    expect(computeInsertionOrder(candidates, 1)).toBe(2000)
    expect(computeInsertionOrder(candidates, 2)).toBe(3000)
    expect(computeInsertionOrder([row('a', undefined)], 1)).toBe(2000)
  })

  it('an empty scoped list yields the first slot value', () => {
    expect(computeInsertionOrder([], 0)).toBe(1000)
  })

  it('mixed edges: above ordered below unordered → above + 500 (the row joins the ordered tier)', () => {
    expect(computeInsertionOrder([row('a', 5), row('b', undefined)], 1)).toBe(505)
  })

  it('mixed edges: above unordered below ordered → below − 500', () => {
    expect(computeInsertionOrder([row('a', undefined), row('b', 10)], 1)).toBe(-490)
  })

  it('a drop into the unordered tail of a mixed list becomes the ordered tier’s last row', () => {
    expect(computeInsertionOrder([row('a', 5), row('b', undefined)], 2)).toBe(1005)
  })
})

// ─── useSessionReorder (the PATCH mutation hook) ───

function makeSession(overrides: Partial<Session>): Session {
  return {
    id: 's_1',
    title: '会话',
    model: null,
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle',
    createdAt: '2026-12-15T08:00:00Z',
    updatedAt: '2026-12-15T08:00:00Z',
    projectId: null,
    ...overrides,
  }
}

interface ReorderHarness {
  client: QueryClient
  update: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
  hook: { current: { reorder(sessionId: string, order: number): void } }
}

/**
 * Mounts the hook under the full provider stack (Api + QueryClient +
 * ToastHost — the toast copy rides the i18n layer like production). The list
 * refetch stays under the test's control through `listResult`: a never-
 * settling promise keeps the settle invalidation from overwriting the cache
 * while the test inspects the rolled-back snapshot.
 */
function renderReorderHarness(initialItems: Session[], updateResult: Promise<Session>, listResult: Promise<SessionList>): ReorderHarness {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData<SessionList>(SESSIONS_QUERY_KEY, { items: initialItems, nextCursor: null })
  const update = vi.fn().mockReturnValue(updateResult)
  const list = vi.fn().mockReturnValue(listResult)
  const api = { sessions: { updateSession: update, listSessions: list } } as unknown as Api
  const hook: ReorderHarness['hook'] = { current: { reorder: (): void => {} } }
  function Harness(): ReactNode {
    hook.current = useSessionReorder()
    return null
  }
  // An active sessions-list observer, so the settle invalidation visibly
  // refetches (invalidateQueries refetches ACTIVE queries only).
  function Probe(): ReactNode {
    useSessionsQuery()
    return null
  }
  render(
    <ApiProvider api={api}>
      <QueryClientProvider client={client}>
        <ToastHost labels={{ close: '关闭' }}>
          <Probe />
          <Harness />
        </ToastHost>
      </QueryClientProvider>
    </ApiProvider>,
  )
  return { client, update, list, hook }
}

function cachedOrders(client: QueryClient): (number | undefined)[] {
  const list = client.getQueryData<SessionList>(SESSIONS_QUERY_KEY)
  return (list?.items ?? []).map((session) => session.order)
}

function reorder(harness: ReorderHarness, sessionId: string, order: number): void {
  act(() => {
    harness.hook.current.reorder(sessionId, order)
  })
}

// A never-settling list refetch (see renderReorderHarness).
const PENDING_LIST: Promise<SessionList> = new Promise(() => {})

describe('useSessionReorder', () => {
  afterEach(cleanup)

  it('PATCHes once with {order} and folds the value into the list cache optimistically', async () => {
    const harness = renderReorderHarness(
      [makeSession({ id: 's_1' }), makeSession({ id: 's_2', updatedAt: '2026-12-14T08:00:00Z' })],
      Promise.resolve(makeSession({ id: 's_1' })),
      PENDING_LIST,
    )
    reorder(harness, 's_1', 7.5)
    expect(harness.update).toHaveBeenCalledTimes(1)
    expect(harness.update.mock.calls[0]?.[0]).toBe('s_1')
    expect(harness.update.mock.calls[0]?.[1]).toEqual({ order: 7.5 })
    // The optimistic fold landed before any server answer.
    expect(cachedOrders(harness.client)).toEqual([7.5, undefined])
    // Settle: the sessions list query invalidates and refetches (pin's discipline).
    await waitFor(() => {
      expect(harness.list).toHaveBeenCalled()
    })
  })

  it('a failed PATCH restores the cached snapshot and fires the existing save-failure toast', async () => {
    const harness = renderReorderHarness(
      [makeSession({ id: 's_1' })],
      Promise.reject(new Error('boom')),
      PENDING_LIST,
    )
    reorder(harness, 's_1', 42)
    expect(harness.update).toHaveBeenCalledTimes(1)
    // The optimistic fold landed first…
    expect(cachedOrders(harness.client)).toEqual([42])
    // …then the rollback restored the pre-drop snapshot, with the toast.
    await waitFor(() => {
      expect(cachedOrders(harness.client)).toEqual([undefined])
    })
    expect(screen.getByText('保存失败，请重试。')).toBeTruthy()
  })

  it('keeps a pending list refetch from clobbering the rollback snapshot', async () => {
    const harness = renderReorderHarness(
      [makeSession({ id: 's_1' })],
      Promise.reject(new Error('boom')),
      PENDING_LIST,
    )
    reorder(harness, 's_1', 42)
    await waitFor(() => {
      expect(cachedOrders(harness.client)).toEqual([undefined])
    })
    // The settle invalidation refetches with a never-settling promise; the
    // rollback snapshot is still what the list renders.
    await act(async () => {
      await Promise.resolve()
    })
    expect(cachedOrders(harness.client)).toEqual([undefined])
  })

  it('does not throw (and does nothing) in bare chrome without providers', () => {
    const { result } = renderHook(() => useSessionReorder())
    expect(() => result.current.reorder('s_1', 7.5)).not.toThrow()
  })
})
