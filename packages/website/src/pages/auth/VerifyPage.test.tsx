import { screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AuthEntry from './AuthEntry.js'
import { ACCOUNT, mountPage, NOT_FOUND, stubJsonFetch } from './harness.js'

/*
 * Email verification tests (specs/website R14; specs/account E7): the page
 * confirms the token from the address bar the moment it opens.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('verify email', () => {
  it('进页面即调 confirm：成功 → 说明卡带账号与「去账号中心」按钮', async () => {
    const fetchMock = stubJsonFetch((url) => (url === '/api/v1/auth/verification/confirm' ? { status: 200, body: ACCOUNT } : NOT_FOUND))
    mountPage(<AuthEntry />, { url: '/auth/verify?token=evt_abc' })
    const notice = await screen.findByText('邮箱已验证，账号：me@example.com')
    expect(notice.closest('[data-part="auth-notice"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: '去账号中心' }).getAttribute('href')).toBe('/account')
    expect(fetchMock.mock.calls).toHaveLength(1)
    const call = fetchMock.mock.calls[0]
    expect(call?.[0]).toBe('/api/v1/auth/verification/confirm')
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ token: 'evt_abc' })
  })

  it('验证失败 INVALID_TOKEN → 提示条与回首页', async () => {
    stubJsonFetch((url) =>
      url === '/api/v1/auth/verification/confirm' ? { status: 400, body: { error: { code: 'INVALID_TOKEN', message: 'bad' } } } : NOT_FOUND,
    )
    mountPage(<AuthEntry />, { url: '/auth/verify?token=evt_expired' })
    expect(await screen.findByText('链接无效或已过期，请重新发起。')).toBeTruthy()
    expect(screen.getByRole('link', { name: '回首页' }).getAttribute('href')).toBe('/')
  })

  it('缺令牌 → 不调接口，直接显示失败提示', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mountPage(<AuthEntry />, { url: '/auth/verify' })
    await screen.findByText('链接无效或已过期，请重新发起。')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
