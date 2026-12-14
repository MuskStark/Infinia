/*
 * StorePage acceptance (cards R10.22, specs/web R130–R131, E248 + E249): the
 * page skeleton's pinned classes, the /extensions escape link, the catalog
 * cards' meta line and action pills, the debounced search, the client-side
 * category filter, the kind parameter, and the failure / loading states.
 */
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StoreEntry } from '@infinia/v2-protocol'

import { initI18n } from '../i18n/index.js'
import { makeEntry, makeInstalled, makeUpdate, renderStorePage, storeHandler, type StoreHarness } from './harness.js'

beforeAll(async () => {
  await initI18n()
})

afterEach(cleanup)

const has = (element: Element | null, token: string): boolean =>
  element !== null && (element.getAttribute('class') ?? '').split(/\s+/).includes(token)

const q = (selector: string): Element => {
  const element = document.querySelector(selector)
  if (element === null) throw new Error(`no element for ${selector}`)
  return element
}

const catalogRequestsOf = (harness: StoreHarness) =>
  harness.requests.filter((request) => request.url.pathname === '/api/v1/store/catalog')

/** The E249 world: A installable, B updatable (installed 1.0.0), C up to date. */
function e249World(): {
  catalog: StoreEntry[]
  installed: ReturnType<typeof makeInstalled>[]
  updates: ReturnType<typeof makeUpdate>[]
} {
  const a = makeEntry({ id: 'app.infinia.a', name: '表格大师' })
  const b = makeEntry({ id: 'app.infinia.b', name: '写作助手', latest: { ...a.latest, version: '1.1.0' } })
  const c = makeEntry({
    id: 'app.infinia.c',
    name: '数据报表',
    category: 'data',
    downloads: 321,
    latest: { ...a.latest, version: '0.9.0' },
  })
  return {
    catalog: [a, b, c],
    installed: [
      makeInstalled({ packageId: 'app.infinia.b', name: '写作助手', version: '1.0.0', servers: [{ id: 'srv', name: 'srv' }], skills: ['s1', 's2'] }),
      makeInstalled({ packageId: 'app.infinia.c', name: '数据报表', version: '0.9.0' }),
    ],
    updates: [makeUpdate({ packageId: 'app.infinia.b', name: '写作助手', installedVersion: '1.0.0', latestVersion: '1.1.0' })],
  }
}

describe('StorePage E248 — 页面骨架', () => {
  it('renders the fill content column with the pinned classes', async () => {
    const harness = await renderStorePage({ handler: storeHandler(e249World()) })
    await screen.findByRole('heading', { name: '插件' })

    const roots = document.querySelectorAll('[data-part="page-scroll"]')
    expect(roots).toHaveLength(1)
    const root = roots[0]!
    expect(has(root, '@container'), '@container').toBe(true)
    expect(has(root, 'overflow-hidden'), 'overflow-hidden').toBe(true)
    expect(has(root, 'overflow-y-auto'), 'no second document scroller').toBe(false)

    const pad = root.firstElementChild
    for (const token of ['px-4', 'py-5', '@2xl:px-8', '@2xl:py-7']) {
      expect(has(pad, token), token).toBe(true)
    }
    const column = pad!.firstElementChild
    expect(has(column, 'mx-auto'), 'mx-auto').toBe(true)
    expect(has(column, 'max-w-none'), 'max-w-none').toBe(true)
    expect(has(column, 'max-w-3xl'), 'store is not a 768 page (R130)').toBe(false)

    const heading = screen.getByRole('heading', { name: '插件' })
    expect(has(heading, 'text-[length:var(--fs-22)]'), 'fs-22').toBe(true)

    const layout = q('[data-part="store-layout"]')
    for (const token of ['mt-5', 'flex', 'min-h-0', 'w-full', 'flex-1', 'gap-6']) {
      expect(has(layout, token), token).toBe(true)
    }
    const aside = q('[data-part="store-aside"]')
    for (const token of ['w-36', 'shrink-0', 'pt-1', 'lg:w-44']) {
      expect(has(aside, token), token).toBe(true)
    }
  })

  it('renders exactly four nav buttons with the pinned tonings and the extensions link', async () => {
    await renderStorePage({ handler: storeHandler(e249World()) })
    await screen.findByRole('heading', { name: '插件' })

    const navs = document.querySelectorAll('[data-part="store-nav"]')
    expect(navs).toHaveLength(4)
    const labels = Array.from(navs).map((nav) => nav.textContent)
    expect(labels[0]).toContain('全部')
    expect(labels[1]).toContain('MCP 服务器')
    expect(labels[2]).toContain('技能')
    expect(labels[3]).toContain('已安装')
    for (const nav of navs) {
      for (const token of ['h-9', 'rounded-xl', 'px-3', 'text-sm']) {
        expect(has(nav, token), token).toBe(true)
      }
      expect(has(nav, 'bg-[color:var(--accent)]'), 'no accent ground on nav').toBe(false)
      expect(has(nav, 'bg-[color:var(--accent-soft)]'), 'no soft accent ground on nav').toBe(false)
    }
    const selected = q('[data-part="store-nav"][data-nav="all"]')
    expect(selected.getAttribute('aria-pressed')).toBe('true')
    expect(has(selected, 'bg-[color:var(--bg-muted)]'), 'selected ground').toBe(true)
    expect(has(selected, 'font-medium'), 'selected weight').toBe(true)
    const idle = q('[data-part="store-nav"][data-nav="mcp"]')
    expect(idle.getAttribute('aria-pressed')).toBe('false')
    expect(has(idle, 'text-[color:var(--text-2)]'), 'idle tone').toBe(true)

    // R130 修订: the /extensions overview stays reachable from the first screen.
    const extensions = q('[data-part="store-nav-extensions"]')
    expect(extensions.tagName).toBe('A')
    expect(extensions.getAttribute('href')).toBe('/extensions')
    expect(extensions.textContent).toContain('扩展')
  })

  it('renders the search box, the local-install button and the gear on the first screen', async () => {
    await renderStorePage({ handler: storeHandler(e249World()) })
    await screen.findByRole('heading', { name: '插件' })

    const search = q('[data-part="store-search"]')
    for (const token of ['h-10', 'rounded-xl', 'border-[color:var(--border-strong)]']) {
      expect(has(search, token), token).toBe(true)
    }
    const input = search.querySelector('input')
    expect(input?.getAttribute('type')).toBe('search')
    expect(input?.getAttribute('aria-label')).toBe('搜索插件')

    const installLocal = q('[data-part="store-install-local"]')
    expect(installLocal.textContent).toBe('从文件安装…')
    for (const token of ['h-10', 'rounded-xl', 'border-[color:var(--border-strong)]']) {
      expect(has(installLocal, token), token).toBe(true)
    }

    const gear = q('[data-part="store-config"]')
    expect(gear.getAttribute('aria-label')).toBe('商店设置')
    for (const token of ['h-10', 'w-10', 'rounded-xl']) {
      expect(has(gear, token), token).toBe(true)
    }
    expect(screen.getByRole('button', { name: '商店设置' })).toBeTruthy()
  })
})

describe('StorePage E249 — 目录卡片与动作', () => {
  it('renders three cards with the pinned meta line and action pills', async () => {
    await renderStorePage({ handler: storeHandler(e249World()) })
    expect(await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')).toBeTruthy()

    const grid = q('[data-part="store-grid"]')
    for (const token of ['grid-cols-1', 'gap-x-4', 'gap-y-2', '@[720px]:grid-cols-2']) {
      expect(has(grid, token), token).toBe(true)
    }
    const cards = document.querySelectorAll('[data-part="store-card"]')
    expect(cards).toHaveLength(3)
    const card = cards[0]!
    for (const token of ['rounded-2xl', 'border-[color:var(--border)]', 'hover:bg-[color:var(--bg-muted)]']) {
      expect(has(card, token), token).toBe(true)
    }

    const actions = document.querySelectorAll('[data-part="store-card-action"]')
    expect(actions).toHaveLength(3)
    expect(actions[0]!.textContent).toBe('安装')
    expect(actions[1]!.textContent).toBe('更新')
    expect(actions[2]!.textContent).toBe('已安装')
    expect(has(actions[0]!, 'bg-[color:var(--accent)]'), 'install is accent').toBe(true)
    expect(has(actions[1]!, 'bg-[color:var(--accent)]'), 'update is accent').toBe(true)
    expect((actions[2] as HTMLButtonElement).disabled).toBe(true)
    expect(has(actions[2]!, 'bg-[color:var(--bg-subtle)]'), 'installed is muted').toBe(true)
  })

  it('debounces the search 250ms before the query reaches the request', async () => {
    vi.useFakeTimers()
    try {
      const harness = await renderStorePage({ handler: storeHandler(e249World()) })
      await act(async () => {})
      await act(async () => {})
      const baseline = catalogRequestsOf(harness).length

      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '表格' } })
      await act(async () => {})
      expect(catalogRequestsOf(harness).some((request) => request.url.searchParams.get('query') === '表格')).toBe(
        false,
      )

      await act(async () => {
        vi.advanceTimersByTime(250)
      })
      await act(async () => {})
      await act(async () => {})
      const settled = catalogRequestsOf(harness).slice(baseline)
      expect(settled.some((request) => request.url.searchParams.get('query') === '表格')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('filters the category client-side without touching the query string', async () => {
    const harness = await renderStorePage({ handler: storeHandler(e249World()) })
    await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')
    const baseline = catalogRequestsOf(harness).length

    fireEvent.click(screen.getByRole('button', { name: '效率' }))
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="store-card"]')).toHaveLength(2)
    })
    // productivity + other (the data entry dropped out).
    expect(screen.queryByText('数据报表')).toBeNull()
    const after = catalogRequestsOf(harness).slice(baseline)
    expect(after).toHaveLength(0)
    for (const request of catalogRequestsOf(harness)) {
      expect(request.url.searchParams.get('category')).toBeNull()
    }
  })

  it('sends kind=skill when the nav selects 技能', async () => {
    const harness = await renderStorePage({ handler: storeHandler(e249World()) })
    await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')

    // The nav button's accessible name carries the count span; query by part.
    fireEvent.click(q('[data-part="store-nav"][data-nav="skill"]'))
    await waitFor(() => {
      const skillRequests = catalogRequestsOf(harness).filter(
        (request) => request.url.searchParams.get('kind') === 'skill',
      )
      expect(skillRequests.length).toBeGreaterThan(0)
    })
    expect(q('[data-part="store-nav"][data-nav="skill"]').getAttribute('aria-pressed')).toBe('true')
  })

  it('answers a 502 with a coded alert plus 重试, and recovers on click', async () => {
    let failing = true
    const world = e249World()
    const harness = await renderStorePage({
      handler: (request) => {
        if (request.method === 'GET' && request.url.pathname === '/api/v1/store/catalog' && failing) {
          return new Response(JSON.stringify({ error: { code: 'UPSTREAM_STORE_FAILED', message: 'upstream down' } }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return storeHandler(world)(request)
      },
    })
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('暂时拿不到插件商店的目录，请稍后重试。')
    // The server's English developer message never reaches the page.
    expect(document.body.textContent).not.toContain('upstream down')

    failing = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await screen.findByText('Infinia 官方 · v1.4.2 · 6203 次下载')
    expect(screen.queryByRole('alert')).toBeNull()
    void harness
  })

  it('shows exactly six skeleton cards while the catalog loads', async () => {
    await renderStorePage({ handler: () => new Promise<Response>(() => {}) })
    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="store-skeleton"]')).toHaveLength(6)
    })
  })
})

describe('StorePage 付费预留 〔2026-12-13 补 · 付费预留〕 — specs/store R26/R27', () => {
  it('a paid card is visibly marked and offers 付费 instead of an Install pill that cannot succeed', async () => {
    const free = makeEntry({ id: 'app.infinia.free', name: '免费插件' })
    const paid = makeEntry({ id: 'app.infinia.paid', name: '付费插件', access: { mode: 'paid' } })
    const harness = await renderStorePage({ handler: storeHandler({ catalog: [free, paid], installed: [], updates: [] }) })
    await screen.findByRole('heading', { name: '插件' })
    await screen.findByText('付费插件')

    const card = document.querySelector('[data-part="store-card"][data-package-id="app.infinia.paid"]')
    expect(card).not.toBeNull()
    const pill = card!.querySelector('[data-part="store-card-action"]')
    expect(pill!.textContent).toBe('付费')
    expect(pill!.getAttribute('data-paid')).toBe('true')
    expect((pill as HTMLButtonElement).disabled).toBe(true)
    // The free card still offers 安装.
    const freePill = document.querySelector('[data-part="store-card"][data-package-id="app.infinia.free"] [data-part="store-card-action"]')
    expect(freePill!.textContent).toBe('安装')
    expect(harness.requests.some((request) => request.url.pathname.endsWith('/install'))).toBe(false)
  })
})
