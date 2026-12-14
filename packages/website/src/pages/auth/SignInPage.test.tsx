import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { App } from '../../App.js'
import { DEFAULT_SITE_CONFIG } from '../../lib/site.js'
import AuthEntry from './AuthEntry.js'
import { ACCOUNT, mountPage, NOT_FOUND, stubJsonFetch, stubPendingFetch } from './harness.js'

/*
 * Sign-in tests (specs/website E7, E8): the error states of the R14 form and
 * the protected-page round trip of the 状态机.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

const SIGN_IN_OK = (url: string) => (url === '/api/v1/auth/sign-in' ? { status: 200, body: ACCOUNT } : NOT_FOUND)
const AUTHORIZE_URL =
  '/authorize?client_id=infinia-desktop&redirect_uri=' +
  encodeURIComponent('http://127.0.0.1:52341/account/callback') +
  '&code_challenge=abc&state=xyz'

function fillSignIn(email: string, password: string) {
  fireEvent.change(screen.getByLabelText('邮箱'), { target: { value: email } })
  fireEvent.change(screen.getByLabelText('口令'), { target: { value: password } })
}

describe('E8 sign-in form errors', () => {
  it('E8 两项都空着提交：两个字段下各一条错误，不调接口', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    const alerts = screen.getAllByRole('alert')
    expect(alerts.map((alert) => alert.textContent)).toEqual(['请输入邮箱', '请输入口令'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('E8 口令错误：400 INVALID_CREDENTIALS → 顶部提示条，按钮恢复可用', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/sign-in'
        ? { status: 400, body: { error: { code: 'INVALID_CREDENTIALS', message: 'wrong credentials' } } }
        : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fillSignIn('me@example.com', 'wrong-pass')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    const alert = await screen.findByText('邮箱或口令不正确。')
    expect(alert.closest('[data-part="form-alert"]')).not.toBeNull()
    // The server's English developer message never reaches the page.
    expect(screen.queryByText('wrong credentials')).toBeNull()
    const button = screen.getByRole('button', { name: '登录' })
    expect((button as HTMLButtonElement).disabled).toBe(false)
    expect(button.getAttribute('aria-busy')).toBe('false')
  })

  it('E8 429 RATE_LIMITED → 顶部提示条', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/sign-in' ? { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'slow down' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await screen.findByText('尝试次数过多，请稍后再试。')
  })

  it('E8 INVALID_BODY 且 details.path=email → 邮箱字段下出现错误文字', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/sign-in'
        ? { status: 400, body: { error: { code: 'INVALID_BODY', message: 'bad body', details: { path: 'email' } } } }
        : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    const email = screen.getByLabelText('邮箱')
    const alert = await screen.findByText('邮箱格式不正确')
    expect(email.closest('div')?.contains(alert)).toBe(true)
    expect(document.querySelector('[data-part="form-alert"]')).toBeNull()
  })

  it('E8 提交期间按钮禁用并带加载圈，应答回来后恢复', async () => {
    let resolveFetch: ((response: Response) => void) | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string | URL, _init?: RequestInit) => new Promise<Response>((resolve) => { resolveFetch = resolve })),
    )
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    const busy = screen.getByRole('button', { name: '登录' })
    expect((busy as HTMLButtonElement).disabled).toBe(true)
    expect(busy.querySelector('[aria-hidden]')?.className).toContain('animate-spin')
    await act(async () => {
      resolveFetch?.(new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS', message: 'x' } }), { status: 400 }))
    })
    await screen.findByText('邮箱或口令不正确。')
    expect((screen.getByRole('button', { name: '登录' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('E8 请求体正确且带 X-Infinia-Request: 1', async () => {
    const fetchMock = stubJsonFetch(SIGN_IN_OK)
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
    expect(fetchMock.mock.calls).toHaveLength(1)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/auth/sign-in')
    const init = call?.[1] ?? {}
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'me@example.com', password: 'correct horse' })
    expect((init.headers as Record<string, string>)['X-Infinia-Request']).toBe('1')
  })

  it('titles the document 登录 · Infinia', () => {
    mountPage(<AuthEntry />, { url: '/auth/sign-in' })
    expect(document.title).toBe('登录 · Infinia')
  })
})

describe('E7 protected pages and the return_to round trip', () => {
  it('E7 未登录打开 /authorize 先去登录；登录成功回到授权页，页头换成头像', async () => {
    stubJsonFetch(SIGN_IN_OK)
    localStorage.setItem('infinia.site.lang', 'zh')
    window.history.replaceState(null, '', AUTHORIZE_URL)
    render(<App bootstrap={{ config: DEFAULT_SITE_CONFIG, account: null }} />)
    // The lazy portal entry lands on the sign-in form with the encoded return_to.
    await screen.findByLabelText('邮箱')
    const expected = `/auth/sign-in?return_to=${encodeURIComponent(AUTHORIZE_URL)}`
    expect(window.location.pathname + window.location.search).toBe(expected)
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await screen.findByRole('link', { name: '账号' })
    expect(window.location.pathname + window.location.search).toBe(AUTHORIZE_URL)
    expect(screen.getByText('Infinia 桌面应用请求访问你的账号')).toBeTruthy()
    const header = screen.getByRole('banner')
    expect(within(header).queryByRole('link', { name: '登录' })).toBeNull()
  })

  it('E7 return_to 不是本站相对路径 → 登录后去 /account', async () => {
    stubJsonFetch(SIGN_IN_OK)
    mountPage(<AuthEntry />, { url: '/auth/sign-in?return_to=' + encodeURIComponent('https://evil.example/') })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
  })

  it('E7 return_to 以 // 开头 → 登录后去 /account', async () => {
    stubJsonFetch(SIGN_IN_OK)
    mountPage(<AuthEntry />, { url: '/auth/sign-in?return_to=' + encodeURIComponent('//evil.example') })
    fillSignIn('me@example.com', 'correct horse')
    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
  })

  it('已登录时打开 /auth/sign-in → 立即去 /account', async () => {
    mountPage(<AuthEntry />, { url: '/auth/sign-in', account: ACCOUNT })
    await waitFor(() => expect(window.location.pathname).toBe('/account'))
  })
})
