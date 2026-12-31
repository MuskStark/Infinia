import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import { ACCOUNT, DEVICE, DEMO_PACKAGE, PUBLISHER_ACCOUNT, jsonResponse, stubFetch } from './test-utils.js'

/*
 * The account center page (specs/website E15, R20): the five cards, the
 * publisher enablement, the protected-page redirect and the sign-out flow.
 * Rendered through the whole <App> so the header's signed-in state is part
 * of the assertions.
 */

function mount(url = '/account', account: typeof ACCOUNT | null = ACCOUNT) {
  localStorage.setItem('infinia.site.lang', 'zh')
  window.history.replaceState(null, '', url)
  return render(<App bootstrap={{ config: DEFAULT_SITE_CONFIG, account }} />)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('E15 账号中心', () => {
  it('已登录、非发布者、邮箱已验证：五张卡与「开通发布」', async () => {
    stubFetch((url) => {
      if (url === '/api/v1/account/devices') return jsonResponse({ items: [DEVICE], nextCursor: null })
      throw new Error(`unexpected ${url}`)
    })
    const { container } = mount()
    await waitFor(() => expect(container.querySelectorAll('[data-part="account-card"]')).toHaveLength(5))
    const titles = [...container.querySelectorAll('[data-part="account-card"] h2')].map((h) => h.textContent)
    expect(titles).toEqual(['资料', '登录设备', '开发者', '账号', '修改口令'])
    expect(document.title).toBe('账号中心 · Infinia')
    expect(screen.getByRole('button', { name: '开通发布' })).toBeTruthy()
    expect(screen.getAllByText('me@example.com').length).toBeGreaterThan(0)
    expect(screen.getByText('已验证')).toBeTruthy()
    expect(await screen.findByText('Infinia · macOS')).toBeTruthy()
    expect(screen.getByText('当前')).toBeTruthy()
    expect(screen.getByText('2026年12月1日')).toBeTruthy()
    expect(screen.getByText('当前')).toBeTruthy()
    expect(screen.getByText('2026年12月1日')).toBeTruthy()
  })

  it('点「开通发布」→ POST publisher → 开发者卡换成「我的插件」表与「新建插件」', async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url === '/api/v1/account/devices') return jsonResponse({ items: [], nextCursor: null })
      if (url === '/api/v1/account/publisher' && init?.method === 'POST') return jsonResponse(PUBLISHER_ACCOUNT)
      if (url === '/api/v1/store/publisher/packages') return jsonResponse({ items: [DEMO_PACKAGE], nextCursor: null })
      throw new Error(`unexpected ${url}`)
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '开通发布' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '新建插件' })).toBeTruthy())
    expect(screen.getByText('我的插件')).toBeTruthy()
    expect(await screen.findByText('Demo')).toBeTruthy()
    expect(screen.getByText('草稿')).toBeTruthy()
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/v1/account/publisher')
    expect(call?.[1]?.method).toBe('POST')
    expect((call?.[1]?.headers as Record<string, string>)['X-Infinia-Request']).toBe('1')
  })

  it('未登录：被送去 /auth/sign-in 并带上 return_to', async () => {
    mount('/account', null)
    await waitFor(() => expect(window.location.pathname).toBe('/auth/sign-in'))
    expect(window.location.search).toBe('?return_to=%2Faccount')
  })

  it('「退出登录」→ POST sign-out → setAccount(null)，页头变回「登录」', async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url === '/api/v1/account/devices') return jsonResponse({ items: [], nextCursor: null })
      if (url === '/api/v1/auth/sign-out' && init?.method === 'POST') return new Response(null, { status: 204 })
      throw new Error(`unexpected ${url}`)
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }))
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    // R53's header carries the sign-in entry twice — the desktop text link
    // and the mobile nav panel's — both back after signing out.
    expect(screen.getAllByRole('link', { name: '登录' }).length).toBeGreaterThan(0)
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/v1/auth/sign-out')
    expect(call?.[1]?.method).toBe('POST')
    expect((call?.[1]?.headers as Record<string, string>)['X-Infinia-Request']).toBe('1')
  })
})
