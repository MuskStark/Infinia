import { fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { flush, makeEntry, mountAt, stubFetch } from './test-helpers.js'
import { StoreDetailPage } from './StoreDetailPage.js'

/*
 * Plugin detail tests (specs/website R16, R17; examples E13, E14).
 */

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

const DOC_TOOLS_ID = 'app.infinia.doc-tools'

/** The E13 entry: Markdown with raw HTML, two versions, the second yanked. */
function e13Entry(): ReturnType<typeof makeEntry> {
  return makeEntry({
    description: '# Doc Tools\n\nReads **docs**.\n\n- a\n- b\n\n```sh\ninfinia validate .\n```\n\n<script>alert(1)</script>',
    versions: [
      { version: '1.2.0', publishedAt: '2026-12-01T00:00:00.000Z', changelog: 'Adds a table of contents.', sha256: 'a'.repeat(64), size: 1_500_000, yanked: false },
      { version: '1.1.0', publishedAt: '2026-11-01T00:00:00.000Z', changelog: 'First release.', sha256: 'b'.repeat(64), size: 1_200_000, yanked: true },
    ],
  })
}

function entryBody(entry: unknown): { status: number; body: unknown } {
  return { status: 200, body: entry }
}

describe('E13 plugin detail', () => {
  it('renders the Markdown overview, both versions and the yanked tag', async () => {
    stubFetch(() => entryBody(e13Entry()))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(screen.getByRole('heading', { level: 1, name: 'Doc Tools' })).toBeDefined()
    expect(screen.getByRole('heading', { level: 2, name: 'Doc Tools' })).toBeDefined()
    expect(screen.getByText('docs', { selector: 'strong' })).toBeDefined()
    const overview = document.querySelector('[data-part="store-overview"]')
    expect(overview).not.toBeNull()
    expect(overview?.querySelectorAll('li')).toHaveLength(2)
    expect(overview?.querySelector('pre code')?.textContent).toBe('infinia validate .')
    expect(document.querySelector('script')).toBeNull()

    expect(screen.getByText('1.2.0')).toBeDefined()
    expect(screen.getByText('1.1.0')).toBeDefined()
    expect(screen.getByText('已撤回')).toBeDefined()

    expect(screen.getByRole('button', { name: '在 Infinia 中安装' })).toBeDefined()
    expect(document.title).toContain('插件详情')
  })

  it('copies the package id and flips the button label to 已复制', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    stubFetch(() => entryBody(e13Entry()))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    const copy = screen.getByRole('button', { name: '复制包 id' })
    fireEvent.click(copy)
    await flush()
    expect(writeText).toHaveBeenCalledWith(DOC_TOOLS_ID)
    expect(screen.getByRole('button', { name: '已复制' })).toBeDefined()
  })

  it('renders the info card rows and the how-to-install steps', async () => {
    stubFetch(() => entryBody(e13Entry()))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(screen.getByText('分类')).toBeDefined()
    expect(screen.getByText('开发工具')).toBeDefined()
    expect(screen.getByText('主页')).toBeDefined()
    expect(screen.getByText('仓库')).toBeDefined()
    expect(screen.getByText('所需权限')).toBeDefined()
    expect(screen.getByText('运行本地程序')).toBeDefined()
    expect(screen.getByText('大小')).toBeDefined()
    expect(screen.getByText('a'.repeat(12))).toBeDefined()
    expect(screen.getByRole('button', { name: '复制包 id' })).toBeDefined()
  })
})

describe('E14 markdown links on the detail page', () => {
  it('links only http(s) targets in a new tab; javascript: stays text', async () => {
    stubFetch(() =>
      entryBody(
        makeEntry({
          description: '[x](https://a.example)\n\n[y](javascript:alert(1))\n\n[z](http://b.example)',
        }),
      ),
    )
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(screen.getByText('[y](javascript:alert(1))')).toBeDefined()
    const anchors = [...document.querySelectorAll('a')].filter((a) => a.textContent === 'x' || a.textContent === 'z')
    expect(anchors.map((a) => a.textContent)).toEqual(['x', 'z'])
    for (const anchor of anchors) {
      expect(anchor.getAttribute('target')).toBe('_blank')
      expect(anchor.getAttribute('rel')).toContain('noopener')
      expect(anchor.getAttribute('rel')).toContain('noreferrer')
    }
  })
})

describe('detail page failure states', () => {
  it('shows the not-found empty state with a link back to the store on 404', async () => {
    stubFetch(() => ({ status: 404, body: { error: { code: 'PACKAGE_NOT_FOUND', message: 'missing' } } }))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(screen.getByText('没有找到这个插件。')).toBeDefined()
    const back = screen.getByRole('link', { name: '回商店' })
    expect(back.getAttribute('href')).toBe('/store')
  })

  it('shows the error notice with retry on a server failure', async () => {
    let broken = true
    stubFetch(() => (broken ? { status: 500, body: { error: { code: 'UPSTREAM_STORE_FAILED', message: 'down' } } } : entryBody(e13Entry())))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(screen.getByRole('alert')).toBeDefined()
    broken = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await flush()

    expect(screen.getByRole('heading', { level: 1, name: 'Doc Tools' })).toBeDefined()
  })

  it('expands the install instructions card on the install button', async () => {
    stubFetch(() => entryBody(e13Entry()))
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(document.querySelector('[data-part="store-install"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '在 Infinia 中安装' }))
    await flush()

    const card = document.querySelector('[data-part="store-install"]')
    expect(card).not.toBeNull()
    expect(scrollIntoView).toHaveBeenCalled()
    // The steps lead through the in-app store as it exists (specs/web R130–R132):
    // the rail's「插件」entry, then the search box, which matches the package id.
    // There is no "install from store by id" command in the app to point at.
    const steps = [...(card?.querySelectorAll('li') ?? [])].map((step) => step.textContent ?? '')
    expect(steps).toHaveLength(3)
    expect(steps[0]).toContain('「插件」')
    expect(steps[1]).toContain('搜索框里粘贴包 id')
    expect(steps[2]).toContain('「安装」')
    expect(card?.textContent).not.toContain('从商店安装')
  })
})

describe('付费预留 〔2026-12-13 补 · 付费预留〕 — specs/store R26/R27', () => {
  it('a paid package is marked and shows the honest state instead of the install button and steps', async () => {
    const paid = makeEntry({ access: { mode: 'paid', price: { currency: 'USD', amount: 900 } } })
    stubFetch(() => entryBody(paid))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()

    expect(document.querySelector('[data-part="store-detail-paid"]')?.textContent).toBe('付费')
    expect(document.querySelector('[data-part="store-detail-paid-state"]')?.textContent).toContain('暂不可安装')
    expect(document.querySelector('[data-part="store-detail-paid-notice"]')?.textContent).toContain('购买功能尚未开放')
    // The install button and its steps never promise what cannot happen.
    expect(screen.queryByRole('button', { name: '在 Infinia 中安装' })).toBeNull()
    expect(screen.queryByText('1.')).toBeNull()
  })

  it('a free package keeps the install button and no paid marks', async () => {
    stubFetch(() => entryBody(e13Entry()))
    mountAt(<StoreDetailPage id={DOC_TOOLS_ID} />, `/store/${DOC_TOOLS_ID}`)
    await flush()
    expect(screen.getByRole('button', { name: '在 Infinia 中安装' })).toBeDefined()
    expect(document.querySelector('[data-part="store-detail-paid"]')).toBeNull()
  })
})
