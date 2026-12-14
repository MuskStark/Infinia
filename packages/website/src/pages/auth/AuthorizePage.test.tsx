import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import AuthEntry from './AuthEntry.js'
import { ACCOUNT, mountPage, NOT_FOUND, stubJsonFetch } from './harness.js'
import { redirectTo } from './model.js'

/*
 * Authorization page tests (specs/website E10, R19). jsdom cannot stub
 * `window.location`, so the redirect seam `redirectTo` (the only place that
 * touches `location.assign`) is mocked and asserted instead.
 */

vi.mock('./model.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./model.js')>()
  return { ...actual, redirectTo: vi.fn() }
})

const redirectToMock = vi.mocked(redirectTo)

const LOOPBACK = 'http://127.0.0.1:52341/account/callback'
const VALID_QUERY = `client_id=infinia-desktop&redirect_uri=${encodeURIComponent(LOOPBACK)}&code_challenge=abc&state=xyz`
const REDIRECT_TO = `${LOOPBACK}?code=ac_1&state=xyz`

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

beforeEach(() => {
  redirectToMock.mockClear()
})

describe('E10 authorize page', () => {
  it('E10 已登录：授权卡、标题、账号行与两枚按钮，标题为 应用授权 · Infinia', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: `/authorize?${VALID_QUERY}`, account: ACCOUNT })
    const card = document.querySelector('[data-part="authorize-card"]')
    expect(card?.className).toContain('max-w-[420px]')
    expect(screen.getByText('Infinia 桌面应用请求访问你的账号')).toBeTruthy()
    expect(screen.getByText('me@example.com')).toBeTruthy()
    expect(screen.getByRole('button', { name: '授权并继续' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy()
    expect(document.title).toBe('应用授权 · Infinia')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('E10 点「授权并继续」→ 请求体恰为三参数，随后以 redirectTo 跳转', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/oauth/authorize' ? { status: 200, body: { redirectTo: REDIRECT_TO } } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: `/authorize?${VALID_QUERY}`, account: ACCOUNT })
    fireEvent.click(screen.getByRole('button', { name: '授权并继续' }))
    await waitFor(() => expect(redirectToMock).toHaveBeenCalled())
    expect(redirectToMock).toHaveBeenCalledWith(REDIRECT_TO)
    expect(fetchMock.mock.calls).toHaveLength(1)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/oauth/authorize')
    const init = call?.[1] ?? {}
    expect(JSON.parse(String(init.body))).toEqual({ redirectUri: LOOPBACK, codeChallenge: 'abc', state: 'xyz' })
    expect((init.headers as Record<string, string>)['X-Infinia-Request']).toBe('1')
  })

  it('E10 点「取消」→ deny 请求并跳回回环地址', async () => {
    const denyTo = `${LOOPBACK}?error=access_denied&state=xyz`
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/oauth/authorize/deny' ? { status: 200, body: { redirectTo: denyTo } } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: `/authorize?${VALID_QUERY}`, account: ACCOUNT })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(redirectToMock).toHaveBeenCalled())
    expect(redirectToMock).toHaveBeenCalledWith(denyTo)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/oauth/authorize/deny')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ redirectUri: LOOPBACK, state: 'xyz' })
  })

  it.each([
    ['缺少 state', `/authorize?client_id=infinia-desktop&redirect_uri=${encodeURIComponent(LOOPBACK)}&code_challenge=abc`],
    ['redirect_uri 不是回环地址', `/authorize?client_id=infinia-desktop&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&code_challenge=abc&state=xyz`],
    ['client_id 不对', `/authorize?client_id=other&redirect_uri=${encodeURIComponent(LOOPBACK)}&code_challenge=abc&state=xyz`],
    ['缺少全部参数', '/authorize'],
  ])('E10 %s → 错误卡且一次请求都不发', (_name, url) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url, account: ACCOUNT })
    const errorCard = document.querySelector('[data-part="authorize-error"]')
    expect(errorCard).not.toBeNull()
    expect(screen.getByText('授权请求不完整或不合法')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '授权并继续' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('E10 接口报错 → 卡顶提示条，留在本页，按钮恢复', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/oauth/authorize' ? { status: 429, body: { error: { code: 'RATE_LIMITED', message: 'slow down' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: `/authorize?${VALID_QUERY}`, account: ACCOUNT })
    fireEvent.click(screen.getByRole('button', { name: '授权并继续' }))
    await screen.findByText('尝试次数过多，请稍后再试。')
    expect(redirectToMock).not.toHaveBeenCalled()
    expect(document.querySelector('[data-part="authorize-card"]')).not.toBeNull()
    expect((screen.getByRole('button', { name: '授权并继续' }) as HTMLButtonElement).disabled).toBe(false)
  })
})
