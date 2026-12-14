import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { flush, makeEntry, mountAt, stubFetch } from './test-helpers.js'
import { StoreDirectoryPage } from './StoreDirectoryPage.js'

/*
 * Store directory tests (specs/website R15, examples E12). Requests are
 * asserted through the fetch stub's first argument, which is the URL string.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

function listBody(items: unknown[]): { status: number; body: unknown } {
  return { status: 200, body: { items, nextCursor: null } }
}

function storeCards(): NodeListOf<Element> {
  return document.querySelectorAll('[data-part="store-card"]')
}

function lastUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  const calls = fetchMock.mock.calls as Array<[string]>
  const call = calls[calls.length - 1]
  expect(call, 'fetch should have been called').toBeDefined()
  return call?.[0] ?? ''
}

describe('E12 store directory', () => {
  it('renders exactly one card per entry with the card classes and the meta line', async () => {
    const fetchMock = stubFetch(() =>
      listBody([
        makeEntry(),
        makeEntry({ id: 'app.infinia.note-sync', name: 'Note Sync', category: 'productivity', iconEmoji: null }),
        makeEntry({ id: 'app.infinia.md-pack', name: 'Markdown Pack', summary: 'A pure skill pack.' }),
      ]),
    )
    mountAt(<StoreDirectoryPage />, '/store')
    await flush()

    const cards = storeCards()
    expect(cards).toHaveLength(3)
    for (const card of cards) {
      expect(card.className).toContain('rounded-2xl')
      expect(card.className).toContain('border')
      expect(card.className).toContain('p-4')
    }
    const first = cards[0]
    expect(first?.textContent).toContain('发布者名 · v1.2.0 · 12 次下载')
    expect(first?.textContent).toContain('查看')
    expect(first?.getAttribute('href')).toBe('/store/app.infinia.doc-tools')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(lastUrl(fetchMock)).toBe('/api/v1/store/packages')
  })

  it('shows exactly six skeleton cards while loading', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Promise<Response>(() => {})),
    )
    mountAt(<StoreDirectoryPage />, '/store')
    expect(document.querySelectorAll('[data-part="store-skeleton-card"]')).toHaveLength(6)
  })

  it('debounces the search input by 250ms before requesting', async () => {
    vi.useFakeTimers()
    try {
      const fetchMock = stubFetch(() => listBody([makeEntry()]))
      mountAt(<StoreDirectoryPage />, '/store')
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      fireEvent.change(screen.getByLabelText('搜索插件'), { target: { value: 'doc' } })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(lastUrl(fetchMock)).toBe('/api/v1/store/packages?query=doc')
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends the category pill with the query and drops it again on 全部', async () => {
    vi.useFakeTimers()
    try {
      const fetchMock = stubFetch(() => listBody([]))
      mountAt(<StoreDirectoryPage />, '/store')
      await vi.advanceTimersByTimeAsync(0)

      fireEvent.change(screen.getByLabelText('搜索插件'), { target: { value: 'doc' } })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })
      expect(lastUrl(fetchMock)).toBe('/api/v1/store/packages?query=doc')

      fireEvent.click(screen.getByRole('button', { name: '开发工具' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(lastUrl(fetchMock)).toBe('/api/v1/store/packages?query=doc&category=developer-tools')

      fireEvent.click(screen.getByRole('button', { name: '全部' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(lastUrl(fetchMock)).toBe('/api/v1/store/packages?query=doc')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the error notice with a retry that refetches on 500', async () => {
    let broken = true
    const fetchMock = stubFetch(() =>
      broken ? { status: 500, body: { error: { code: 'UPSTREAM_STORE_FAILED', message: 'down' } } } : listBody([makeEntry()]),
    )
    mountAt(<StoreDirectoryPage />, '/store')
    await flush()

    expect(screen.getByRole('alert').textContent).toContain('目录服务暂时不可用')
    const callsAfterFailure = fetchMock.mock.calls.length
    broken = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await flush()

    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFailure)
    expect(storeCards()).toHaveLength(1)
  })

  it('shows the empty state for an empty list', async () => {
    stubFetch(() => listBody([]))
    mountAt(<StoreDirectoryPage />, '/store')
    await flush()

    expect(document.querySelector('[data-part="store-empty"]')).not.toBeNull()
  })

  it('English reads "1 download" for a single download and "downloads" otherwise', async () => {
    stubFetch(() => listBody([makeEntry({ id: 'app.infinia.once', downloads: 1 }), makeEntry()]))
    mountAt(<StoreDirectoryPage />, '/store', 'en')
    await flush()

    const cards = storeCards()
    expect(cards[0]?.textContent).toContain('发布者名 · v1.2.0 · 1 download')
    expect(cards[0]?.textContent).not.toContain('1 downloads')
    expect(cards[1]?.textContent).toContain('发布者名 · v1.2.0 · 12 downloads')
  })
})

describe('付费预留 〔2026-12-13 补 · 付费预留〕 — specs/store R26', () => {
  it('a paid entry carries the 付费 badge; a free entry none', async () => {
    const paid = makeEntry({ id: 'app.infinia.paid', name: '付费插件', access: { mode: 'paid' } })
    const free = makeEntry({ id: 'app.infinia.free', name: '免费插件', access: undefined })
    stubFetch(() => ({ status: 200, body: { items: [paid, free], nextCursor: null } }))
    mountAt(<StoreDirectoryPage />, '/store')
    await flush()
    const paidCard = document.querySelector('[data-part="store-card"][href*="app.infinia.paid"]')
    expect(paidCard?.querySelector('[data-part="store-card-paid"]')?.textContent).toBe('付费')
    const freeCard = document.querySelector('[data-part="store-card"][href*="app.infinia.free"]')
    expect(freeCard?.querySelector('[data-part="store-card-paid"]')).toBeNull()
  })
})
